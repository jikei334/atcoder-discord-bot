import { ChatInputCommandInteraction, Interaction, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { getReports, getConfig, ReportRecord } from '../data/store';
import { ALGO_TYPES, HEURISTIC_TYPES, buildRanking, selectDisplayEntries, formatBreakdown } from '../lib/ranking';

export const data = new SlashCommandBuilder()
  .setName('ranking')
  .setDescription('参加回数ランキングを表示します');

export async function execute(interaction: Interaction): Promise<void> {
  if (!interaction.isChatInputCommand()) return;
  await handleCommand(interaction);
}

async function handleCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const [config, reports] = await Promise.all([getConfig(), getReports()]);

  const filtered = config.periodStartDate
    ? reports.filter(r => (r.contestStartDate ?? r.reportedAt.slice(0, 10)) >= config.periodStartDate!)
    : reports;

  const periodLabel = config.periodStartDate
    ? `${config.periodStartDate} 〜 現在`
    : '全期間';

  const lines: string[] = [`📊 **参加回数ランキング**（${periodLabel}）`];

  lines.push('');
  lines.push(...buildCategorySection('🧮 アルゴリズム全体', filtered, r => ALGO_TYPES.includes(r.contestType), interaction.user.id));
  lines.push('');
  lines.push(...buildCategorySection('🔵 ABC のみ', filtered, r => r.contestType === 'ABC', interaction.user.id));
  lines.push('');
  lines.push(...buildCategorySection('🟡 ヒューリスティック', filtered, r => HEURISTIC_TYPES.includes(r.contestType), interaction.user.id));

  await interaction.editReply(lines.join('\n'));
}

function buildCategorySection(
  title: string,
  reports: ReportRecord[],
  filter: (r: ReportRecord) => boolean,
  requesterId: string,
): string[] {
  const ranking = buildRanking(reports.filter(filter));

  const lines: string[] = [`**${title}**`];

  if (ranking.length === 0) {
    lines.push('　参加者がいません');
    return lines;
  }

  const medals = ['🥇', '🥈', '🥉'];
  for (const entry of selectDisplayEntries(ranking, requesterId)) {
    const medal = entry.rank <= 3 ? medals[entry.rank - 1] : `${entry.rank}位`;
    lines.push(`${medal} **${entry.name}**　${formatBreakdown(entry.counts)}　計${entry.total}回`);
  }

  return lines;
}
