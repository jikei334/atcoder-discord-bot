import { ReportRecord } from '../src/data/store';

let seq = 0;

export function makeReport(overrides: Partial<ReportRecord> = {}): ReportRecord {
  seq += 1;
  return {
    id: `report-${seq}`,
    discordUserId: 'user-1',
    discordDisplayName: 'Alice',
    contestId: `abc${400 + seq}`,
    contestName: `ABC${400 + seq}`,
    contestType: 'ABC',
    contestStartDate: '2026-12-01',
    solvedProblems: ['A', 'B'],
    comment: '',
    reportedAt: '2026-12-01T13:00:00.000Z',
    channelId: null,
    messageId: null,
    ...overrides,
  };
}

// 指定ユーザーの報告を n 件作る
export function reportsFor(userId: string, name: string, n: number, overrides: Partial<ReportRecord> = {}): ReportRecord[] {
  return Array.from({ length: n }, () => makeReport({ discordUserId: userId, discordDisplayName: name, ...overrides }));
}
