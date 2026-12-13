import { describe, expect, it } from 'vitest';
import { buildWeeklyRankingMessages, formatMonthDay, getLastWeekRange } from '../../src/tasks/weeklyRanking';
import { makeReport, reportsFor } from '../helpers';

describe('getLastWeekRange', () => {
  it('月曜 9:00 JST の実行で、直前の月曜〜日曜を返す', () => {
    // 2026/12/7（月）9:00 JST = 2026/12/7 0:00 UTC
    expect(getLastWeekRange(new Date('2026-12-07T00:00:00Z'))).toEqual({
      start: '2026-11-30',
      end: '2026-12-07',
      last: '2026-12-06',
    });
  });

  it('JST では月曜だが UTC ではまだ日曜の時間帯でも JST 基準で計算する', () => {
    // 2026/12/7（月）0:30 JST = 2026/12/6（日）15:30 UTC
    expect(getLastWeekRange(new Date('2026-12-06T15:30:00Z')).start).toBe('2026-11-30');
  });

  it('日曜に実行すると、その週ではなく前の完了した週を返す', () => {
    // 2026/12/13（日）23:59 JST
    expect(getLastWeekRange(new Date('2026-12-13T14:59:00Z'))).toEqual({
      start: '2026-11-30',
      end: '2026-12-07',
      last: '2026-12-06',
    });
  });

  it('月・年をまたぐ週', () => {
    // 2027/1/4（月）9:00 JST
    expect(getLastWeekRange(new Date('2027-01-04T00:00:00Z'))).toEqual({
      start: '2026-12-28',
      end: '2027-01-04',
      last: '2027-01-03',
    });
  });
});

describe('formatMonthDay', () => {
  it('ゼロ埋めなしの M/D にする', () => {
    expect(formatMonthDay('2026-06-01')).toBe('6/1');
    expect(formatMonthDay('2026-12-31')).toBe('12/31');
  });
});

describe('buildWeeklyRankingMessages', () => {
  const range = { start: '2026-11-30', end: '2026-12-07', last: '2026-12-06' };

  it('期間内（月曜〜日曜）の報告だけを集計する', () => {
    const messages = buildWeeklyRankingMessages([
      makeReport({ discordUserId: 'a', discordDisplayName: 'Alice', contestStartDate: '2026-11-29' }), // 前週の日曜 → 対象外
      makeReport({ discordUserId: 'a', discordDisplayName: 'Alice', contestStartDate: '2026-11-30' }), // 月曜
      makeReport({ discordUserId: 'a', discordDisplayName: 'Alice', contestStartDate: '2026-12-06' }), // 日曜
      makeReport({ discordUserId: 'b', discordDisplayName: 'Bob', contestStartDate: '2026-12-07' }),   // 翌週の月曜 → 対象外
    ], range);

    expect(messages).toEqual({
      summary: '📊 今週のランキング（11/30〜12/6）',
      threadName: '週次ランキング 11/30〜12/6',
      body: '📊 **週次ランキング**（11/30〜12/6）\n\n🥇 **Alice**　ABC×2　計2回',
    });
  });

  it('上位3位まで（同率を含む）を表示する', () => {
    const messages = buildWeeklyRankingMessages([
      ...reportsFor('a', 'Alice', 3, { contestStartDate: '2026-12-01' }),
      ...reportsFor('b', 'Bob', 2, { contestStartDate: '2026-12-01' }),
      ...reportsFor('c', 'Carol', 1, { contestStartDate: '2026-12-01' }),
      ...reportsFor('d', 'Dave', 1, { contestStartDate: '2026-12-01' }),
    ], range);

    expect(messages!.body.split('\n').slice(2)).toEqual([
      '🥇 **Alice**　ABC×3　計3回',
      '🥈 **Bob**　ABC×2　計2回',
      '🥉 **Carol**　ABC×1　計1回',
      '🥉 **Dave**　ABC×1　計1回',
    ]);
  });

  it('参加者が0人の週は null（スキップ）', () => {
    expect(buildWeeklyRankingMessages([makeReport({ contestStartDate: '2026-11-01' })], range)).toBeNull();
    expect(buildWeeklyRankingMessages([], range)).toBeNull();
  });
});
