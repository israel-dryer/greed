import { GameRules, GreedGame, Turn, TurnOutcomeType, TurnScoreSegment } from './types';

export interface BankResult {
  outcome: TurnOutcomeType;
  finalTotal: number;
  exceededBy: number;
  penaltyApplied: number;
}

/** Add the points of a turn to a total, and apply the overshoot rule. */
export function applyBank(total: number, points: number, rules: GameRules): BankResult {
  const exceededBy = total + points - rules.targetScore;
  if (!rules.mustHitExactly || exceededBy <= 0) {
    return { outcome: 'BANK', finalTotal: total + points, exceededBy: 0, penaltyApplied: 0 };
  }
  switch (rules.overshootPenaltyType) {
    case 'lose_full_bank':
      return { outcome: 'PENALTY', finalTotal: Math.max(0, total - points), exceededBy, penaltyApplied: points };
    case 'lose_overshoot_only':
      return { outcome: 'BANK', finalTotal: rules.targetScore, exceededBy, penaltyApplied: exceededBy };
    case 'cap_at_target':
      return { outcome: 'BANK', finalTotal: rules.targetScore, exceededBy, penaltyApplied: 0 };
  }
}

/**
 * Custom scores used to be saved as text, so they were joined to the total instead of added.
 * Replay the affected games from the points that were entered. Other games are not returned.
 */
export function repairTextScores(games: GreedGame[], turns: Turn[]): { games: GreedGame[]; turns: Turn[] } {
  const repaired: { games: GreedGame[]; turns: Turn[] } = { games: [], turns: [] };
  const isText = (value: unknown) => typeof value === 'string';

  for (const game of games) {
    const gameTurns = turns
      .filter(t => t.gameId === game.id && !t.voided)
      .sort((a, b) => a.turnNumber - b.turnNumber);
    const isAffected = Object.values(game.totals).some(isText) || gameTurns.some(t =>
      [t.turnPoints, t.totalBefore, t.totalAfter, ...t.segments.map(s => s.points)].some(isText));
    if (!isAffected) continue;

    const totals: Record<number, number> = Object.fromEntries(game.playerIds.map(id => [id, 0]));
    let lastBank: GreedGame['lastBank'] = null;

    for (const turn of gameTurns) {
      const carryOver: number | undefined = lastBank?.amount;
      const segments: TurnScoreSegment[] = turn.segments.map(s => ({
        ...s,
        points: s.source === 'carry_over' && carryOver !== undefined ? carryOver : Number(s.points)
      }));
      const turnPoints = segments.reduce((sum, s) => sum + s.points, 0);
      const totalBefore = totals[turn.playerId] ?? 0;
      const result: BankResult | null = turn.outcome === 'BUST' ? null : applyBank(totalBefore, turnPoints, game.rules);
      const totalAfter = result?.finalTotal ?? totalBefore;
      const deltaApplied = totalAfter - totalBefore;
      totals[turn.playerId] = totalAfter;

      repaired.turns.push({
        ...turn, segments, turnPoints, totalBefore, totalAfter, deltaApplied,
        outcome: result?.outcome ?? 'BUST',
        flags: result
          ? { ...turn.flags, triggeredOvershoot: result.exceededBy > 0, exceededTargetBy: result.exceededBy || undefined }
          : turn.flags
      });

      if (result?.outcome === 'BANK' && deltaApplied > 0) {
        lastBank = { playerId: turn.playerId, amount: deltaApplied, turnId: turn.id!, at: turn.endedAt };
      } else if (!result || (game.rules.allowCarryOverBank && turn.onBoardBefore && lastBank?.playerId !== turn.playerId)) {
        lastBank = null;
      }
    }
    repaired.games.push({ ...game, totals, lastBank });
  }
  return repaired;
}
