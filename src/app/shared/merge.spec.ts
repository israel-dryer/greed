import {GameData, mergeGameData} from './merge';
import {DEFAULT_GAME_RULES, DEFAULT_PLAYER_STATS, GreedGame, Player, Turn} from './types';

const player = (id: number, name: string, isUser: 0 | 1 = 0): Player =>
  ({id, name, isUser, isActive: 1, ...DEFAULT_PLAYER_STATS});

const turn = (id: number, gameId: number, playerId: number, changes: Partial<Turn> = {}): Turn => ({
  id, gameId, playerId, turnNumber: 1, roundNumber: 1, playerIndex: 0, endedAt: 1, segments: [],
  turnPoints: 500, outcome: 'BANK', deltaApplied: 500, totalBefore: 0, totalAfter: 500,
  onBoardBefore: false, onBoardAfter: true, ...changes
});

const game = (id: number, createdOn: number, roster: Player[], changes: Partial<GreedGame> = {}): GreedGame => ({
  id, createdOn, startedOn: createdOn, status: 'in_progress', rules: DEFAULT_GAME_RULES,
  playerIds: roster.map(p => p.id!), roster: roster.map(p => ({id: p.id!, name: p.name})),
  currentPlayerIndex: 0, turnNumber: 1,
  totals: Object.fromEntries(roster.map(p => [p.id!, 0])),
  onBoard: Object.fromEntries(roster.map(p => [p.id!, false])),
  lastBank: null, ...changes
});

describe('mergeGameData', () => {
  it('keeps games from both sides and remaps every id of the local game', () => {
    const [ann, bob] = [player(1, 'Ann', 1), player(2, 'Bob')];
    const [cat, localAnn] = [player(1, 'Cat'), player(2, 'ann ', 1)];
    const cloud: GameData = {players: [ann, bob], games: [game(1, 100, [ann, bob])], turns: [turn(1, 1, 1)]};
    const local: GameData = {
      players: [cat, localAnn],
      games: [game(1, 200, [cat, localAnn], {
        status: 'finished', winnerPlayerId: 1,
        totals: {1: 500, 2: 50}, onBoard: {1: true, 2: false},
        lastBank: {playerId: 1, amount: 500, turnId: 1, at: 1}
      })],
      turns: [turn(1, 1, 1)]
    };

    const merged = mergeGameData(cloud, local);

    expect(merged.players.map(p => [p.id, p.name])).toEqual([[1, 'Ann'], [2, 'Bob'], [3, 'Cat']]);
    expect(merged.games.length).toBe(2);
    expect(merged.games[0]).toEqual(cloud.games[0]);
    const added = merged.games[1];
    expect(added.id).toBe(2);
    expect(added.playerIds).toEqual([3, 1]);
    expect(added.roster.map(p => p.id)).toEqual([3, 1]);
    expect(added.totals).toEqual({3: 500, 1: 50});
    expect(added.onBoard).toEqual({3: true, 1: false});
    expect(added.winnerPlayerId).toBe(3);
    expect(added.lastBank).toEqual({playerId: 3, amount: 500, turnId: 2, at: 1});
    expect(merged.turns.map(t => [t.id, t.gameId, t.playerId])).toEqual([[1, 1, 1], [2, 2, 3]]);
    expect(merged.gameIds.get(1)).toBe(2);
    expect(merged.changedPlayerIds.sort()).toEqual([1, 3]);
  });

  it('changes nothing when both sides are the same', () => {
    const [ann, bob] = [player(1, 'Ann', 1), player(2, 'Bob')];
    const data: GameData = {players: [ann, bob], games: [game(1, 100, [ann, bob])], turns: [turn(1, 1, 1)]};
    const merged = mergeGameData(data, data);
    expect(merged.players).toEqual(data.players);
    expect(merged.games).toEqual(data.games);
    expect(merged.turns).toEqual(data.turns);
    expect(merged.changedPlayerIds).toEqual([]);
  });

  it('keeps the version of a game that is further along', () => {
    const [ann, bob] = [player(1, 'Ann', 1), player(2, 'Bob')];
    const players = [ann, bob];
    const short: GameData = {players, games: [game(1, 100, players)], turns: [turn(1, 1, 1)]};
    const long: GameData = {players, games: [game(1, 100, players, {turnNumber: 3})], turns: [turn(1, 1, 1), turn(2, 1, 2)]};
    for (const merged of [mergeGameData(short, long), mergeGameData(long, short)]) {
      expect(merged.games.length).toBe(1);
      expect(merged.games[0].turnNumber).toBe(3);
      expect(merged.turns.length).toBe(2);
    }
  });

  it('treats an undone turn as progress', () => {
    const ann = player(1, 'Ann', 1);
    const cloud: GameData = {players: [ann], games: [game(1, 100, [ann], {turnNumber: 2})], turns: [turn(1, 1, 1)]};
    const local: GameData = {
      players: [ann], games: [game(1, 100, [ann])], turns: [turn(1, 1, 1, {voided: {at: 2, reason: 'undo'}})]
    };
    const merged = mergeGameData(cloud, local);
    expect(merged.games[0].turnNumber).toBe(1);
    expect(merged.turns[0].voided).toBeDefined();
  });
});
