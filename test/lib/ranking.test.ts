import { describe, expect, it } from 'vitest';
import { ALGO_TYPES, HEURISTIC_TYPES, buildRanking, formatBreakdown, selectDisplayEntries } from '../../src/lib/ranking';
import { makeReport, reportsFor } from '../helpers';

describe('buildRanking', () => {
  it('参加者がいなければ空配列を返す', () => {
    expect(buildRanking([])).toEqual([]);
  });

  it('ユーザーごとに種別内訳と合計を集計する', () => {
    const ranking = buildRanking([
      makeReport({ discordUserId: 'a', discordDisplayName: 'Alice', contestType: 'ABC' }),
      makeReport({ discordUserId: 'a', discordDisplayName: 'Alice', contestType: 'ABC' }),
      makeReport({ discordUserId: 'a', discordDisplayName: 'Alice', contestType: 'ARC' }),
      makeReport({ discordUserId: 'b', discordDisplayName: 'Bob', contestType: 'AHC-Long' }),
    ]);

    expect(ranking).toEqual([
      { id: 'a', rank: 1, name: 'Alice', counts: { ABC: 2, ARC: 1 }, total: 3 },
      { id: 'b', rank: 2, name: 'Bob', counts: { 'AHC-Long': 1 }, total: 1 },
    ]);
  });

  it('同率は同順位にし、次の順位を飛ばさない（dense ranking）', () => {
    // Issue #15 の例: [5, 4, 4, 1, 1, 1]
    const ranking = buildRanking([
      ...reportsFor('alice', 'Alice', 5),
      ...reportsFor('bob', 'Bob', 4),
      ...reportsFor('carol', 'Carol', 4),
      ...reportsFor('dave', 'Dave', 1),
      ...reportsFor('eve', 'Eve', 1),
      ...reportsFor('frank', 'Frank', 1),
    ]);

    expect(ranking.map(r => [r.name, r.rank, r.total])).toEqual([
      ['Alice', 1, 5],
      ['Bob', 2, 4],
      ['Carol', 2, 4],
      ['Dave', 3, 1],
      ['Eve', 3, 1],
      ['Frank', 3, 1],
    ]);
  });

  it('報告の順序に関係なく合計の降順に並べる', () => {
    const ranking = buildRanking([
      ...reportsFor('low', 'Low', 1),
      ...reportsFor('high', 'High', 3),
    ]);

    expect(ranking.map(r => r.id)).toEqual(['high', 'low']);
  });
});

describe('selectDisplayEntries', () => {
  const ranking = buildRanking([
    ...reportsFor('u1', 'U1', 6),
    ...reportsFor('u2', 'U2', 5),
    ...reportsFor('u3', 'U3', 4),
    ...reportsFor('u4', 'U4', 3),
    ...reportsFor('u5', 'U5', 2),
  ]);

  it('自分が3位以内なら上位3位のみ', () => {
    expect(selectDisplayEntries(ranking, 'u2').map(r => r.id)).toEqual(['u1', 'u2', 'u3']);
  });

  it('自分が4位以下なら上位3位 + 自分', () => {
    expect(selectDisplayEntries(ranking, 'u5').map(r => r.id)).toEqual(['u1', 'u2', 'u3', 'u5']);
  });

  it('自分が未参加なら上位3位のみ', () => {
    expect(selectDisplayEntries(ranking, 'nobody').map(r => r.id)).toEqual(['u1', 'u2', 'u3']);
  });

  it('同率で3位以内が4人以上いれば全員表示する', () => {
    const tied = buildRanking([
      ...reportsFor('a', 'A', 3),
      ...reportsFor('b', 'B', 2),
      ...reportsFor('c', 'C', 1),
      ...reportsFor('d', 'D', 1),
    ]);

    expect(selectDisplayEntries(tied, 'nobody').map(r => [r.id, r.rank])).toEqual([
      ['a', 1], ['b', 2], ['c', 3], ['d', 3],
    ]);
  });
});

describe('formatBreakdown', () => {
  it('種別×回数をカンマ区切りで並べる', () => {
    expect(formatBreakdown({ ABC: 3, 'AHC-Long': 1 })).toBe('ABC×3, AHC-Long×1');
  });

  it('空なら空文字', () => {
    expect(formatBreakdown({})).toBe('');
  });
});

describe('カテゴリ定義', () => {
  it('アルゴリズム全体とヒューリスティックで全種別を重複なくカバーする', () => {
    const all = [...ALGO_TYPES, ...HEURISTIC_TYPES];
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual(['ABC', 'AGC', 'AHC-Long', 'AHC-Short', 'ARC', 'AWC', 'Other']);
  });
});
