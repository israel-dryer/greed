import Dexie from 'dexie';
import {AppDb} from './database';
import {calculatePlayerStats} from './player-stats';
import {DEFAULT_GAME_RULES, GreedGame, Turn} from './types';

const game = (id: number, changes: Partial<GreedGame>): GreedGame => ({
  id, createdOn: id, startedOn: id, endedOn: id * 100, status: 'finished', rules: DEFAULT_GAME_RULES,
  playerIds: [1, 2], roster: [{id: 1, name: 'Ann'}, {id: 2, name: 'Bob'}],
  currentPlayerIndex: 0, turnNumber: 1, totals: {1: 0, 2: 0}, onBoard: {1: true, 2: true}, ...changes
});

const turn = (id: number, gameId: number, changes: Partial<Turn> = {}): Turn => ({
  id, gameId, playerId: 1, turnNumber: id, roundNumber: 1, playerIndex: 0, endedAt: 1, segments: [],
  turnPoints: 500, outcome: 'BANK', deltaApplied: 500, totalBefore: 0, totalAfter: 500,
  onBoardBefore: true, onBoardAfter: true, ...changes
});

const games = [
  game(1, {winnerPlayerId: 1, totals: {1: 10000, 2: 4000}}),
  game(2, {winnerPlayerId: 2, totals: {1: 7000, 2: 10000}}),
  game(3, {status: 'abandoned', winnerPlayerId: null, totals: {1: 12000, 2: 0}}),
  game(4, {status: 'in_progress', endedOn: undefined, totals: {1: 13000, 2: 0}})
];
const turns = [
  turn(1, 1),
  turn(2, 1, {outcome: 'BUST', deltaApplied: 0}),
  turn(3, 2, {outcome: 'PENALTY', deltaApplied: -300}),
  turn(4, 2, {deltaApplied: 9000, voided: {at: 1, reason: 'undo'}}),
  turn(5, 2, {playerId: 2, deltaApplied: 8000}),
  turn(6, 3, {deltaApplied: 5000}),
  turn(7, 4, {deltaApplied: 6000})
];
const expected = {
  lastPlayed: 200, gamesPlayed: 2, gamesWon: 1, gamesLost: 1, highestGame: 10000,
  turnsTaken: 3, totalBanked: 500, largestBank: 500, busts: 1, penalties: 1, totalPenalty: 300
};

describe('calculatePlayerStats', () => {
  it('counts only finished games', () => {
    expect(calculatePlayerStats(1, games, turns)).toEqual(expected);
  });

  it('returns zeros for a player without finished games', () => {
    const stats = calculatePlayerStats(3, games, turns);
    expect(Object.values(stats).every(value => value === 0)).toBeTrue();
  });
});

describe('AppDb', () => {
  it('recalculates the statistics of existing players', async () => {
    await Dexie.delete('GreedDb');
    const old = new Dexie('GreedDb');
    old.version(1).stores({
      games: '++id,createdOn,status',
      players: '++id,[isUser+isActive],isUser,isActive',
      turns: '++id,gameId,playerId,turnNumber,roundNumber,endedAt,[gameId+turnNumber]',
      settings: '++id'
    });
    // a custom score that was saved as text
    const textTurn = {...turns[0], segments: [{points: '500', source: 'custom', at: 1}], turnPoints: '0500'};
    await old.table('games').bulkAdd(games);
    await old.table('turns').bulkAdd([textTurn, ...turns.slice(1)]);
    await old.table('players').add({id: 1, name: 'Ann', isUser: 1, isActive: 1, gamesPlayed: 4, gamesWon: 1});
    old.close();

    const db = new AppDb();
    try {
      expect(await db.players.get(1)).toEqual({id: 1, name: 'Ann', isUser: 1, isActive: 1, ...expected, highestGame: 7000});
      expect((await db.games.get(1))!.totals).toEqual({1: 500, 2: 0});
      expect((await db.turns.get(1))!.turnPoints).toBe(500);
      expect(await db.games.count()).toBe(4);
      expect(await db.turns.count()).toBe(7);
    } finally {
      await db.delete();
    }
  });
});
