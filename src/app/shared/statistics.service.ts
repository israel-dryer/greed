import { Injectable } from '@angular/core';
import { db } from './database';
import { calculatePlayerStats } from './player-stats';

export interface GameStats {
  totalTurns: number;
  rounds: number;
  avgBank: number;
  bustPct: number;
  totalBanked: number;
}

@Injectable({
  providedIn: 'root'
})
export class StatisticsService {

  async updatePlayerStatsById(id: number): Promise<void> {
    const games = await db.games.toArray();
    const turns = await db.turns.where({ playerId: id }).toArray();
    await db.players.update(id, calculatePlayerStats(id, games, turns));
  }

  async getGameStats(gameId: number): Promise<GameStats> {
    const game = await db.games.get(gameId);
    if (!game) {
      return {
        totalTurns: 0,
        rounds: 0,
        avgBank: 0,
        bustPct: 0,
        totalBanked: 0
      };
    }

    const allTurns = await db.turns.where({ gameId }).toArray();
    const turns = allTurns.filter(t => !t.voided);

    const totalTurns = turns.length;
    const rounds = totalTurns > 0
      ? Math.max(...turns.map(t => t.roundNumber))
      : 0;

    const positiveBanks = turns.filter(t => t.outcome === 'BANK' && t.deltaApplied > 0);
    const totalBanked = positiveBanks.reduce((sum, t) => sum + t.deltaApplied, 0);
    const avgBank = positiveBanks.length > 0 ? totalBanked / positiveBanks.length : 0;

    const busts = turns.filter(t => t.outcome === 'BUST').length;
    const bustPct = totalTurns > 0 ? (busts / totalTurns) * 100 : 0;

    return {
      totalTurns,
      rounds,
      avgBank,
      bustPct,
      totalBanked
    };
  }

  async getGlobalStats(): Promise<{
    totalGames: number;
    totalTurns: number;
    totalPlayers: number;
  }> {
    const totalGames = await db.games.count();
    const allTurns = await db.turns.toArray();
    const totalTurns = allTurns.filter(t => !t.voided).length;
    const totalPlayers = await db.players.where({ isActive: 1 }).count();

    return {
      totalGames,
      totalTurns,
      totalPlayers
    };
  }
}
