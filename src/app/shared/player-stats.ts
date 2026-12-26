import { GreedGame, PlayerStats, Turn } from './types';

/** Statistics from finished games. In-progress and abandoned games don't count. */
export function calculatePlayerStats(playerId: number, games: GreedGame[], turns: Turn[]): PlayerStats {
  const finished = games.filter(g => g.status === 'finished' && g.playerIds.includes(playerId));
  const gameIds = new Set(finished.map(g => g.id));
  const playerTurns = turns.filter(t => t.playerId === playerId && !t.voided && gameIds.has(t.gameId));

  const gamesWon = finished.filter(g => g.winnerPlayerId === playerId).length;
  const banks = playerTurns
    .filter(t => t.outcome === 'BANK' && t.deltaApplied > 0)
    .map(t => t.deltaApplied);
  const penalties = playerTurns.filter(t => t.outcome === 'PENALTY');

  return {
    lastPlayed: Math.max(0, ...finished.map(g => g.endedOn ?? g.startedOn)),
    gamesPlayed: finished.length,
    gamesWon,
    gamesLost: finished.length - gamesWon,
    highestGame: Math.max(0, ...finished.map(g => g.totals[playerId] ?? 0)),
    turnsTaken: playerTurns.length,
    totalBanked: banks.reduce((sum, points) => sum + points, 0),
    largestBank: Math.max(0, ...banks),
    busts: playerTurns.filter(t => t.outcome === 'BUST').length,
    penalties: penalties.length,
    totalPenalty: penalties.reduce((sum, t) => sum + Math.abs(t.deltaApplied), 0)
  };
}
