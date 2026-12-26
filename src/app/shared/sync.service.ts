import {inject, Injectable} from '@angular/core';
import {
  collection,
  doc,
  getDocs,
  writeBatch,
  deleteDoc,
  query,
  Unsubscribe
} from 'firebase/firestore';
import {auth, firestore} from './firebase';
import {AuthService} from './auth.service';
import {db} from './database';
import {mergeGameData} from './merge';
import {repairTextScores} from './scoring';
import {GameService} from '../game/game.service';
import {PlayService} from '../play/play.service';
import {StatisticsService} from './statistics.service';
import {clearSyncedDocs, getSyncedDocs, hashDoc, setSyncedDocs} from './sync-state';
import {GreedGame, Player, Settings, Turn} from './types';

const APP_PREFIX = 'greed';
// Account the local data was last synced with
const SYNCED_UID_KEY = 'Greed.syncedUid';
// Account whose cloud data still has to be merged into the local data
const PENDING_MERGE_KEY = 'Greed.pendingMergeUid';
// Firestore keeps retrying while offline or over quota, so stop waiting at some point
const UPLOAD_TIMEOUT_MS = 30_000;

@Injectable({
  providedIn: 'root'
})
export class SyncService {
  private readonly authService = inject(AuthService);
  private readonly statisticsService = inject(StatisticsService);
  private readonly gameService = inject(GameService);
  private readonly playService = inject(PlayService);
  private unsubscribers: Unsubscribe[] = [];
  private loginSync?: Promise<void>;
  private lastUpload: Promise<void> = Promise.resolve();

  private getUserCollection(collectionName: string) {
    const uid = this.authService.getUserId() ?? auth.currentUser?.uid;
    if (!uid) throw new Error('User not authenticated');
    // Path: users/{uid}/{app}-{collection} e.g. users/abc123/greed-players
    return collection(firestore, 'users', uid, `${APP_PREFIX}-${collectionName}`);
  }

  // Remove undefined values recursively (Firestore doesn't accept undefined)
  private cleanForFirestore(obj: any): any {
    if (obj === null || obj === undefined) {
      return null;
    }
    if (Array.isArray(obj)) {
      return obj.map(item => this.cleanForFirestore(item));
    }
    if (typeof obj === 'object') {
      const cleaned: any = {};
      for (const [key, value] of Object.entries(obj)) {
        if (value !== undefined) {
          cleaned[key] = this.cleanForFirestore(value);
        }
      }
      return cleaned;
    }
    return obj;
  }

  async syncToCloud(): Promise<void> {
    const uid = this.authService.getUserId();
    if (!uid) return;

    // Uploading before the merge is done would overwrite cloud records that use the same ids
    if (this.loginSync || localStorage.getItem(PENDING_MERGE_KEY) === uid) {
      await this.onUserLogin();
    }
    await this.upload(uid);
  }

  // Uploads run one at a time, so a slow upload isn't sent again by the next one
  private async upload(uid: string): Promise<void> {
    const upload = this.lastUpload.catch(() => undefined).then(() => this.uploadChanges(uid));
    this.lastUpload = upload;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('The cloud is not responding. Please try again later.')), UPLOAD_TIMEOUT_MS);
    });
    try {
      await Promise.race([upload, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  // Upload only the documents that differ from the last known cloud version
  private async uploadChanges(uid: string): Promise<void> {
    if (this.authService.getUserId() !== uid && auth.currentUser?.uid !== uid) return;

    const syncedDocs = getSyncedDocs(uid);
    const changes: Record<string, string> = {};
    const batch = writeBatch(firestore);
    const addIfChanged = (collectionName: string, id: number, data: any) => {
      const key = `${collectionName}/${id}`;
      const hash = hashDoc(data);
      if (syncedDocs[key] === hash) return;
      batch.set(doc(this.getUserCollection(collectionName), String(id)), data);
      changes[key] = hash;
    };

    for (const player of await db.players.toArray()) {
      addIfChanged('players', player.id!, this.cleanForFirestore(player));
    }
    for (const game of await db.games.toArray()) {
      addIfChanged('games', game.id!, this.cleanForFirestore(game));
    }
    for (const turn of await db.turns.toArray()) {
      addIfChanged('turns', turn.id!, this.cleanForFirestore(turn));
    }
    const settings = await db.settings.get(1);
    if (settings) {
      addIfChanged('settings', 1, this.cleanForFirestore(settings));
    }

    if (Object.keys(changes).length > 0) {
      await batch.commit();
      setSyncedDocs(uid, {...getSyncedDocs(uid), ...changes});
    }
    localStorage.setItem(SYNCED_UID_KEY, uid);
    console.log('Data synced to cloud');
  }

  private async syncFromCloud(uid: string): Promise<void> {
    const cloudDocs: Record<string, string> = {};

    // Fetch players
    const playersSnapshot = await getDocs(query(this.getUserCollection('players')));
    const cloudPlayers: Player[] = [];
    playersSnapshot.forEach(doc => {
      cloudDocs[`players/${doc.id}`] = hashDoc(doc.data());
      cloudPlayers.push(doc.data() as Player);
    });

    // Fetch games
    const gamesSnapshot = await getDocs(query(this.getUserCollection('games')));
    const cloudGames: GreedGame[] = [];
    gamesSnapshot.forEach(doc => {
      cloudDocs[`games/${doc.id}`] = hashDoc(doc.data());
      cloudGames.push(doc.data() as GreedGame);
    });

    // Fetch turns
    const turnsSnapshot = await getDocs(query(this.getUserCollection('turns')));
    const cloudTurns: Turn[] = [];
    turnsSnapshot.forEach(doc => {
      cloudDocs[`turns/${doc.id}`] = hashDoc(doc.data());
      cloudTurns.push(doc.data() as Turn);
    });

    // Fetch settings
    const settingsSnapshot = await getDocs(query(this.getUserCollection('settings')));
    let cloudSettings: Settings | null = null;
    settingsSnapshot.forEach(doc => {
      cloudDocs[`settings/${doc.id}`] = hashDoc(doc.data());
      cloudSettings = doc.data() as Settings;
    });

    // Local data that belongs to another account is not merged into this one
    const syncedUid = localStorage.getItem(SYNCED_UID_KEY);
    const isOtherAccount = syncedUid !== null && syncedUid !== uid;
    let changedPlayerIds: number[] = [];
    let gameIds: Map<number, number> | undefined;
    const activeGameId = (await this.gameService.getActiveGame())?.id;

    await db.transaction('rw', db.players, db.games, db.turns, db.settings, async () => {
      if (cloudPlayers.length > 0 || cloudGames.length > 0) {
        const cloud = {players: cloudPlayers, games: cloudGames, turns: cloudTurns};
        const local = isOtherAccount
          ? {players: [], games: [], turns: []}
          : {
            players: await db.players.toArray(),
            games: await db.games.toArray(),
            turns: await db.turns.toArray()
          };
        const merged = mergeGameData(cloud, local);
        // An older version may have saved custom scores as text in the cloud
        const repaired = repairTextScores(merged.games, merged.turns);
        changedPlayerIds = [...merged.changedPlayerIds, ...repaired.games.flatMap(g => g.playerIds)];
        gameIds = merged.gameIds;

        await db.players.clear();
        await db.players.bulkPut(merged.players);
        await db.games.clear();
        await db.games.bulkPut(merged.games);
        await db.games.bulkPut(repaired.games);
        await db.turns.clear();
        await db.turns.bulkPut(merged.turns);
        await db.turns.bulkPut(repaired.turns);
      }
      if (cloudSettings) {
        await db.settings.put(cloudSettings, 1);
      }
    });
    setSyncedDocs(uid, cloudDocs);
    localStorage.removeItem(PENDING_MERGE_KEY);

    // These point at records by id, and the ids may have changed
    localStorage.removeItem('Greed.activePlayer');
    if (gameIds && activeGameId !== undefined) {
      const id = gameIds.get(activeGameId);
      await this.playService.reloadActiveGame(id === undefined ? undefined : await db.games.get(id));
    }

    // Players saved to the cloud by an older version don't have all the statistics yet
    const outdatedPlayerIds = (await db.players.toArray())
      .filter(p => p.gamesLost === undefined)
      .map(p => p.id!);
    for (const id of new Set([...changedPlayerIds, ...outdatedPlayerIds])) {
      await this.statisticsService.updatePlayerStatsById(id);
    }

    console.log('Data synced from cloud');
  }

  async deleteCloudData(): Promise<void> {
    const uid = this.authService.getUserId();
    if (!uid) return;

    clearSyncedDocs();

    // Delete all user data from Firestore
    const collections = ['players', 'games', 'turns', 'settings'];

    for (const collectionName of collections) {
      const snapshot = await getDocs(this.getUserCollection(collectionName));
      for (const docSnap of snapshot.docs) {
        await deleteDoc(docSnap.ref);
      }
    }

    console.log('Cloud data deleted');
  }

  // Call this when user logs in
  onUserLogin(): Promise<void> {
    this.loginSync ??= this.mergeAndUpload().finally(() => this.loginSync = undefined);
    return this.loginSync;
  }

  private async mergeAndUpload(): Promise<void> {
    const uid = this.authService.getUserId() ?? auth.currentUser?.uid;
    if (!uid) return;
    localStorage.setItem(PENDING_MERGE_KEY, uid);
    // First merge the cloud data into the local data
    await this.syncFromCloud(uid);
    // Then upload the merged result. The data is safe locally, so sign-in doesn't wait for it.
    this.upload(uid).catch(err => console.error('Failed to upload after sign-in:', err));
  }

  // Call this when user logs out
  onUserLogout(): void {
    // Unsubscribe from any real-time listeners
    this.unsubscribers.forEach(unsub => unsub());
    this.unsubscribers = [];
  }
}
