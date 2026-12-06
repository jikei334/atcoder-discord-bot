import { ReportRecord, ContestType } from '../data/store';

export const ALGO_TYPES: ContestType[] = ['ABC', 'ARC', 'AGC', 'AWC', 'Other'];
export const HEURISTIC_TYPES: ContestType[] = ['AHC-Short', 'AHC-Long'];

export interface RankingEntry {
  id: string;
  rank: number;
  name: string;
  counts: Partial<Record<ContestType, number>>;
  total: number;
}

// ユーザーごとに参加回数を集計し、dense ranking で順位を付ける
export function buildRanking(reports: ReportRecord[]): RankingEntry[] {
  const userMap = new Map<string, { name: string; counts: Partial<Record<ContestType, number>>; total: number }>();
  for (const r of reports) {
    if (!userMap.has(r.discordUserId)) {
      userMap.set(r.discordUserId, { name: r.discordDisplayName, counts: {}, total: 0 });
    }
    const entry = userMap.get(r.discordUserId)!;
    entry.counts[r.contestType] = (entry.counts[r.contestType] ?? 0) + 1;
    entry.total += 1;
  }

  const sorted = [...userMap.entries()].sort((a, b) => b[1].total - a[1].total);
  const ranking: RankingEntry[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const [id, data] = sorted[i];
    const rank = i === 0 ? 1
      : data.total === sorted[i - 1][1].total ? ranking[i - 1].rank
      : ranking[i - 1].rank + 1;
    ranking.push({ id, rank, ...data });
  }
  return ranking;
}

// 上位3位まで + 自分（3位以内でなければ末尾に追加）
export function selectDisplayEntries(ranking: RankingEntry[], requesterId: string): RankingEntry[] {
  const topEntries = ranking.filter(r => r.rank <= 3);
  const self = ranking.find(r => r.id === requesterId);
  const selfInTop = topEntries.some(r => r.id === requesterId);
  return selfInTop || !self ? topEntries : [...topEntries, self];
}

export function formatBreakdown(counts: Partial<Record<ContestType, number>>): string {
  return Object.entries(counts)
    .map(([type, count]) => `${type}×${count}`)
    .join(', ');
}
