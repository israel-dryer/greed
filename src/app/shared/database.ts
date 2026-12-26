import Dexie, { Table } from "dexie";
import { calculatePlayerStats } from "./player-stats";
import { GreedGame, Player, Turn, Settings, DEFAULT_SETTINGS } from "./types";

export class AppDb extends Dexie {

  games!: Table<GreedGame, number>;
  players!: Table<Player, number>;
  settings!: Table<Settings, number>;
  turns!: Table<Turn, number>;
  isPersistent = false;

  constructor() {
    super('GreedDb');
    this.persist().then(isPersistent => {
      this.isPersistent = isPersistent;
      console.log('Storage is persistent: ', this.isPersistent);
    });

    this.version(1).stores({
      games: '++id,createdOn,status',
      players: '++id,[isUser+isActive],isUser,isActive',
      turns: '++id,gameId,playerId,turnNumber,roundNumber,endedAt,[gameId+turnNumber]',
      settings: '++id'
    });

    // Losses and highest game were added, and only finished games count now
    this.version(2).upgrade(async tx => {
      const games = await tx.table<GreedGame>('games').toArray();
      const turns = await tx.table<Turn>('turns').toArray();
      await tx.table<Player>('players').toCollection().modify(player => {
        Object.assign(player, calculatePlayerStats(player.id!, games, turns));
      });
    });

    this.on('populate', () => {
      this.settings.add({ ...DEFAULT_SETTINGS });
    });
  }

  async persist() {
    return navigator.storage && navigator.storage.persist && navigator.storage.persist();
  }
}

export const db = new AppDb();
