import {GreedGame, Player, Turn} from './types';

export interface GameData {
  players: Player[];
  games: GreedGame[];
  turns: Turn[];
}

export interface MergeResult extends GameData {
  /** Local game ids mapped to the ids in the merged data. */
  gameIds: Map<number, number>;
  /** Players whose statistics must be recalculated because games were added or updated. */
  changedPlayerIds: number[];
}

const maxId = (items: { id?: number }[]) => items.reduce((max, x) => Math.max(max, x.id ?? 0), 0);
const normalize = (name: string) => name.trim().toLowerCase();

/**
 * Combine cloud and local data without losing games from either side.
 *
 * Ids are auto-incremented per device, so the same id can mean different records. Cloud ids are
 * kept, and local records that are not in the cloud get new ids. Games are matched by `createdOn`.
 */
export function mergeGameData(cloud: GameData, local: GameData): MergeResult {
  const players = [...cloud.players];
  const games = new Map(cloud.games.map(g => [g.id!, g]));
  const cloudGamesByDate = new Map(cloud.games.map(g => [g.createdOn, g]));
  const playerIds = matchPlayers(cloud, local, cloudGamesByDate);

  // add local players that are not in the cloud
  const cloudHasUser = cloud.players.some(p => p.isUser);
  let nextPlayerId = maxId(cloud.players);
  for (const player of local.players) {
    if (playerIds.has(player.id!)) continue;
    const id = ++nextPlayerId;
    playerIds.set(player.id!, id);
    players.push({...player, id, isUser: cloudHasUser ? 0 : player.isUser});
  }

  const cloudTurnsByGame = groupTurns(cloud.turns);
  const localTurnsByGame = groupTurns(local.turns);
  const mergedTurns = new Map(cloudTurnsByGame);
  const gameIds = new Map<number, number>();
  const changedPlayerIds = new Set<number>();
  let nextGameId = maxId(cloud.games);
  let nextTurnId = maxId(cloud.turns);

  const mapPlayerId = (id: number) => playerIds.get(id) ?? id;
  const mapPlayerKeys = <T>(record: Record<number, T>): Record<number, T> =>
    Object.fromEntries(Object.entries(record).map(([id, value]) => [mapPlayerId(Number(id)), value]));

  for (const game of local.games) {
    const twin = cloudGamesByDate.get(game.createdOn);
    const gameId = twin?.id ?? ++nextGameId;
    gameIds.set(game.id!, gameId);

    const localTurns = localTurnsByGame.get(game.id!) ?? [];
    const cloudTurns = twin ? cloudTurnsByGame.get(twin.id!) ?? [] : [];
    if (twin && !isFurtherAlong(game, localTurns, twin, cloudTurns)) continue;

    const turns = localTurns.map((turn, i) => ({
      ...turn,
      id: cloudTurns[i]?.id ?? ++nextTurnId,
      gameId,
      playerId: mapPlayerId(turn.playerId)
    }));
    mergedTurns.set(gameId, turns);

    const merged: GreedGame = {
      ...game,
      id: gameId,
      playerIds: game.playerIds.map(mapPlayerId),
      roster: game.roster.map(p => ({...p, id: mapPlayerId(p.id)})),
      totals: mapPlayerKeys(game.totals),
      onBoard: mapPlayerKeys(game.onBoard)
    };
    if (game.lastBank) {
      const {playerId, turnId} = game.lastBank;
      const index = localTurns.findIndex(t => t.id === turnId);
      merged.lastBank = {...game.lastBank, playerId: mapPlayerId(playerId), turnId: turns[index]?.id ?? turnId};
    }
    if (game.winnerPlayerId) merged.winnerPlayerId = mapPlayerId(game.winnerPlayerId);
    games.set(gameId, merged);
    merged.playerIds.forEach(id => changedPlayerIds.add(id));
  }

  return {
    players,
    games: [...games.values()],
    turns: [...mergedTurns.values()].flat(),
    gameIds,
    changedPlayerIds: [...changedPlayerIds]
  };
}

/** Map local player ids to cloud player ids. Each cloud player is matched at most once. */
function matchPlayers(cloud: GameData, local: GameData, cloudGamesByDate: Map<number, GreedGame>) {
  const ids = new Map<number, number>();
  const used = new Set<number>();
  const match = (localId?: number, cloudId?: number) => {
    if (localId === undefined || cloudId === undefined || ids.has(localId) || used.has(cloudId)) return;
    ids.set(localId, cloudId);
    used.add(cloudId);
  };

  // players in the same seat of the same game
  for (const game of local.games) {
    const twin = cloudGamesByDate.get(game.createdOn);
    if (twin) game.roster.forEach((p, i) => match(p.id, twin.roster[i]?.id));
  }
  // same id and name
  for (const p of local.players) {
    match(p.id, cloud.players.find(c => c.id === p.id && normalize(c.name) === normalize(p.name))?.id);
  }
  // the account owner
  match(local.players.find(p => p.isUser)?.id, cloud.players.find(p => p.isUser)?.id);
  // same name
  for (const p of local.players) {
    match(p.id, cloud.players.find(c => !used.has(c.id!) && normalize(c.name) === normalize(p.name))?.id);
  }
  return ids;
}

function groupTurns(turns: Turn[]) {
  const groups = new Map<number, Turn[]>();
  for (const turn of [...turns].sort((a, b) => a.id! - b.id!)) {
    const group = groups.get(turn.gameId);
    if (group) group.push(turn);
    else groups.set(turn.gameId, [turn]);
  }
  return groups;
}

function isFurtherAlong(local: GreedGame, localTurns: Turn[], cloud: GreedGame, cloudTurns: Turn[]) {
  const localEnded = local.status !== 'in_progress';
  const cloudEnded = cloud.status !== 'in_progress';
  if (localEnded !== cloudEnded) return localEnded;
  return countActions(localTurns) > countActions(cloudTurns);
}

/** An undone turn is kept and marked as voided, so it counts as two actions: the turn and the undo. */
function countActions(turns: Turn[]) {
  return turns.length + turns.filter(t => t.voided).length;
}
