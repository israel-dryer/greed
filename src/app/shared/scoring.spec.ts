import {applyBank, repairTextScores} from './scoring';
import {DEFAULT_GAME_RULES, GreedGame, Turn, TurnScoreSegment} from './types';

const text = (value: string) => value as unknown as number;
const segment = (points: number, source: TurnScoreSegment['source'] = 'custom'): TurnScoreSegment => ({points, source, at: 1});

const turn = (id: number, playerId: number, segments: TurnScoreSegment[], changes: Partial<Turn> = {}): Turn => ({
  id, gameId: 1, playerId, turnNumber: id, roundNumber: 1, playerIndex: playerId - 1, endedAt: id, segments,
  turnPoints: 0, outcome: 'BANK', deltaApplied: 0, totalBefore: 0, totalAfter: 0,
  onBoardBefore: true, onBoardAfter: true, ...changes
});

const game = (totals: Record<number, number>): GreedGame => ({
  id: 1, createdOn: 1, startedOn: 1, status: 'finished', rules: DEFAULT_GAME_RULES, playerIds: [1, 2],
  roster: [{id: 1, name: 'Ann'}, {id: 2, name: 'Bob'}], currentPlayerIndex: 0, turnNumber: 5,
  totals, onBoard: {1: true, 2: true}, lastBank: null, winnerPlayerId: 1
});

describe('applyBank', () => {
  it('applies the overshoot rule', () => {
    const rules = DEFAULT_GAME_RULES;
    expect(applyBank(9000, 1000, rules)).toEqual({outcome: 'BANK', finalTotal: 10000, exceededBy: 0, penaltyApplied: 0});
    expect(applyBank(9000, 1500, rules)).toEqual({outcome: 'PENALTY', finalTotal: 7500, exceededBy: 500, penaltyApplied: 1500});
    expect(applyBank(9000, 1500, {...rules, overshootPenaltyType: 'lose_overshoot_only'}))
      .toEqual({outcome: 'BANK', finalTotal: 10000, exceededBy: 500, penaltyApplied: 500});
    expect(applyBank(9000, 1500, {...rules, overshootPenaltyType: 'cap_at_target'}))
      .toEqual({outcome: 'BANK', finalTotal: 10000, exceededBy: 500, penaltyApplied: 0});
    expect(applyBank(9000, 1500, {...rules, mustHitExactly: false}).finalTotal).toBe(10500);
  });
});

describe('repairTextScores', () => {
  it('replays a game with text scores', () => {
    const turns = [
      turn(1, 1, [segment(text('1500'))], {turnPoints: text('01500'), totalAfter: 1500}),
      turn(2, 2, [segment(1500, 'carry_over'), segment(100, 'preset')], {turnPoints: 1600, totalAfter: 1600}),
      // the joined total 001500500 was over the target
      turn(3, 1, [segment(500, 'preset')], {outcome: 'PENALTY', deltaApplied: -500, totalBefore: text('001500')}),
      turn(4, 2, [segment(200)], {outcome: 'BUST'}),
      turn(5, 2, [segment(text('900'))], {voided: {at: 1, reason: 'undo'}})
    ];
    const repaired = repairTextScores([game({1: 1000, 2: text('001600')})], turns);

    expect(repaired.games[0].totals).toEqual({1: 2000, 2: 1600});
    expect(repaired.games[0].winnerPlayerId).toBe(1);
    expect(repaired.games[0].lastBank).toBeNull();
    expect(repaired.turns.map(t => [t.outcome, t.turnPoints, t.deltaApplied, t.totalAfter])).toEqual([
      ['BANK', 1500, 1500, 1500], ['BANK', 1600, 1600, 1600], ['BANK', 500, 500, 2000], ['BUST', 200, 0, 1600]
    ]);
    expect(repairTextScores(repaired.games, repaired.turns).games).toEqual([]);
  });

  it('leaves other games alone', () => {
    expect(repairTextScores([game({1: 500, 2: 0})], [turn(1, 1, [segment(500)])])).toEqual({games: [], turns: []});
  });
});
