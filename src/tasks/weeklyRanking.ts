import cron from 'node-cron';
import { Client, TextChannel } from 'discord.js';
import { getReports, ReportRecord } from '../data/store';
import { buildRanking, formatBreakdown } from '../lib/ranking';

const DAY_MS = 24 * 60 * 60 * 1000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export interface WeekRange {
  start: string; // 月曜（YYYY-MM-DD, JST）
  end: string;   // 翌週の月曜（排他）
  last: string;  // 日曜（表示用）
}

export function startWeeklyRankingTask(client: Client): void {
  // 毎週月曜 9:00 JST
  cron.schedule('0 9 * * 1', () => postWeeklyRanking(client), { timezone: 'Asia/Tokyo' });
}

async function postWeeklyRanking(client: Client): Promise<void> {
  const channelId = process.env.RANKING_CHANNEL_ID;
  if (!channelId) return;

  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel || !(channel instanceof TextChannel)) return;

  const messages = buildWeeklyRankingMessages(await getReports(), getLastWeekRange());
  if (!messages) return;

  const summaryMessage = await channel.send(messages.summary);
  const thread = await summaryMessage.startThread({ name: messages.threadName });
  await thread.send(messages.body);
}

// 直前の月曜〜日曜（JST）。月曜に実行すると前週、それ以外の曜日でも直近の完了した週を返す
export function getLastWeekRange(now: Date = new Date()): WeekRange {
  // JST の壁時計を UTC の日付フィールドに載せて、暦日として計算する
  const jst = new Date(now.getTime() + JST_OFFSET_MS);
  const daysSinceMonday = (jst.getUTCDay() + 6) % 7; // 月曜=0 … 日曜=6
  const thisMonday = Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate() - daysSinceMonday);
  const toDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

  return {
    start: toDate(thisMonday - 7 * DAY_MS),
    end: toDate(thisMonday),
    last: toDate(thisMonday - DAY_MS),
  };
}

// 'YYYY-MM-DD' → 'M/D'
export function formatMonthDay(date: string): string {
  const [, month, day] = date.split('-').map(Number);
  return `${month}/${day}`;
}

// 参加者がいない週は null（投稿をスキップする）
export function buildWeeklyRankingMessages(
  reports: ReportRecord[],
  range: WeekRange,
): { summary: string; threadName: string; body: string } | null {
  const inRange = reports.filter(r => {
    const d = r.contestStartDate ?? r.reportedAt.slice(0, 10);
    return d >= range.start && d < range.end;
  });

  const ranking = buildRanking(inRange);
  if (ranking.length === 0) return null;

  const period = `${formatMonthDay(range.start)}〜${formatMonthDay(range.last)}`;
  const medals = ['🥇', '🥈', '🥉'];
  const lines: string[] = [`📊 **週次ランキング**（${period}）`, ''];
  for (const entry of ranking.filter(r => r.rank <= 3)) {
    lines.push(`${medals[entry.rank - 1]} **${entry.name}**　${formatBreakdown(entry.counts)}　計${entry.total}回`);
  }

  return {
    summary: `📊 今週のランキング（${period}）`,
    threadName: `週次ランキング ${period}`,
    body: lines.join('\n'),
  };
}
