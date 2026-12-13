import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChatInputCommandInteraction,
  EmbedBuilder,
  GuildTextBasedChannel,
  Interaction,
  MessageFlags,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuInteraction,
  ButtonInteraction,
  TextInputBuilder,
  TextInputStyle,
  ModalBuilder,
  ModalSubmitInteraction,
} from 'discord.js';
import { v4 as uuidv4 } from 'uuid';
import { fetchRecentContests, fetchProblemIds, fetchAcceptedProblems, detectContestType, isDailyTraining, Contest } from '../api/atcoder';
import { getUser, findReport, findReportById, upsertReport, setReportMessage, ContestType } from '../data/store';
import { getMemberDisplayName, getMemberAvatarURL } from '../lib/discord';

function colorFromUserId(userId: string): number {
  let hash = 0;
  for (const ch of userId) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  // 暗すぎる色を避けるため上位ビットを立てる
  return 0x404040 + (hash % 0xBFBFBF);
}

// Bot がアップロードできるファイルサイズの上限（ブーストなしのサーバー）
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export const data = new SlashCommandBuilder()
  .setName('report')
  .setDescription('コンテストへの参加を報告します')
  .addAttachmentOption(option =>
    option
      .setName('image')
      .setNameLocalization('ja', '画像')
      .setDescription('報告に添付する画像・GIF（任意、10MB まで）')
      .setRequired(false)
  );

interface ReportImage {
  url: string;
  name: string;
}

// 添付ファイルが画像として投稿できるか。問題があればエラーメッセージを返す
export function validateReportImage(attachment: { contentType: string | null; size: number }): string | null {
  if (!attachment.contentType?.startsWith('image/')) {
    return '添付できるのは画像（GIF・PNG・JPEG など）だけです。';
  }
  if (attachment.size > MAX_IMAGE_BYTES) {
    return '添付できる画像は 10MB までです。';
  }
  return null;
}

const DEFAULT_PROBLEM_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];

interface ReportSession {
  mode: 'new' | 'edit';
  reportId?: string; // edit のとき、修正対象の報告
  contestId: string;
  contestName: string;
  contestType: ContestType;
  contestStartDate: string; // YYYY-MM-DD（JST）
  problemLabels: string[];
  selected: Set<string>;
  comment: string; // 「送信」だけ押したときに使う感想（修正時は既存の感想）
  target?: { channelId: string; messageId: string }; // 書き換える投稿（修正ボタンを押した投稿）
  image?: ReportImage; // /report で添付された画像（修正時は既存の投稿の画像をそのまま残す）
}

// インタラクション間で状態を保持するための一時ストア（メモリ内）
const sessions = new Map<string, ReportSession>();
// /report 実行時に添付された画像（コンテストを選ぶまで保持する）
const pendingImages = new Map<string, ReportImage>();

export async function execute(interaction: Interaction): Promise<void> {
  if (interaction.isChatInputCommand()) {
    await handleCommand(interaction);
  } else if (interaction.isStringSelectMenu()) {
    await handleSelectMenu(interaction);
  } else if (interaction.isButton()) {
    await handleButton(interaction);
  } else if (interaction.isModalSubmit()) {
    await handleModalSubmit(interaction);
  }
}

async function handleCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  const attachment = interaction.options.getAttachment('image');
  if (attachment) {
    const error = validateReportImage(attachment);
    if (error) {
      await interaction.reply({ content: error, flags: MessageFlags.Ephemeral });
      return;
    }
    pendingImages.set(interaction.user.id, { url: attachment.url, name: attachment.name });
  } else {
    pendingImages.delete(interaction.user.id);
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  let contests: Contest[];
  try {
    contests = await fetchRecentContests();
  } catch {
    await interaction.editReply('コンテスト一覧の取得に失敗しました。時間をおいて再試行してください。');
    return;
  }

  if (contests.length === 0) {
    await interaction.editReply('直近のコンテストが見つかりませんでした。');
    return;
  }

  const { main, dailyTraining } = splitContestsForSelect(contests, Date.now() / 1000);
  const options = main.map(contestOption);
  if (dailyTraining.length > 0) {
    options.push({
      label: 'AtCoder Daily Training',
      value: DAILY_TRAINING_OPTION,
      description: `直近 ${dailyTraining.length} 回から選択`,
    });
  }

  await interaction.editReply({ content: 'コンテストを選択してください：', components: [contestSelectRow(options)] });
}

const MAX_SELECT_OPTIONS = 25;
const DAILY_TRAINING_OPTION = '__daily_training__';

// 終了済みを終了が新しい順に並べ、開催中・開催予定はその後ろに終了が近い順で並べる
function sortContestsForSelect(contests: Contest[], now: number): Contest[] {
  return [...contests].sort((a, b) => {
    const endA = a.start_epoch_second + a.duration_second;
    const endB = b.start_epoch_second + b.duration_second;
    const futureA = endA > now;
    const futureB = endB > now;
    if (futureA !== futureB) return futureA ? 1 : -1; // 未来は後ろへ
    if (futureA) return endA - endB;                   // 未来同士: 終了が近い順
    return endB - endA;                                // 過去同士: 終了が新しい順
  });
}

// セレクトメニューの上限（25 件）に収まるよう、開催数の多い Daily Training は 1 項目にまとめ、2 段目で回を選ばせる
export function splitContestsForSelect(contests: Contest[], now: number): { main: Contest[]; dailyTraining: Contest[] } {
  const sorted = sortContestsForSelect(contests, now);
  const dailyTraining = sorted.filter(isDailyTraining).slice(0, MAX_SELECT_OPTIONS);
  const others = sorted.filter(c => !isDailyTraining(c));
  const main = others.slice(0, dailyTraining.length > 0 ? MAX_SELECT_OPTIONS - 1 : MAX_SELECT_OPTIONS);
  return { main, dailyTraining };
}

function contestOption(c: Contest) {
  return {
    label: c.title,
    value: c.id,
    description: new Date(c.start_epoch_second * 1000).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' }),
  };
}

function contestSelectRow(options: { label: string; value: string; description: string }[]) {
  const select = new StringSelectMenuBuilder()
    .setCustomId('report:contest')
    .setPlaceholder('コンテストを選択してください')
    .addOptions(options);
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select);
}

async function handleSelectMenu(interaction: StringSelectMenuInteraction): Promise<void> {
  const [, action] = interaction.customId.split(':');
  if (action !== 'contest') return;

  await interaction.deferUpdate();

  const contestId = interaction.values[0];

  // 「AtCoder Daily Training」を選んだら、2 段目で回を選ばせる
  if (contestId === DAILY_TRAINING_OPTION) {
    let contests: Contest[];
    try {
      contests = await fetchRecentContests();
    } catch {
      await interaction.editReply({ content: 'コンテスト一覧の取得に失敗しました。', components: [] });
      return;
    }
    const { dailyTraining } = splitContestsForSelect(contests, Date.now() / 1000);
    if (dailyTraining.length === 0) {
      await interaction.editReply({ content: '直近の Daily Training が見つかりませんでした。', components: [] });
      return;
    }
    await interaction.editReply({
      content: 'Daily Training の回を選択してください：',
      components: [contestSelectRow(dailyTraining.map(contestOption))],
    });
    return;
  }

  let contests: Contest[];
  let problemLabels: string[];
  try {
    [contests, problemLabels] = await Promise.all([
      fetchRecentContests(),
      fetchProblemIds(contestId).catch(() => [] as string[]),
    ]);
  } catch {
    await interaction.editReply({ content: 'コンテスト情報の取得に失敗しました。', components: [] });
    return;
  }

  const contest = contests.find(c => c.id === contestId);
  if (!contest) {
    await interaction.editReply({ content: 'コンテストが見つかりませんでした。', components: [] });
    return;
  }

  const detectedType = detectContestType(contest);
  const contestType: ContestType = detectedType ?? 'Other';

  if (problemLabels.length === 0) {
    problemLabels = DEFAULT_PROBLEM_LABELS;
  }

  // AtCoder ID が登録済みなら AC 済み問題を自動チェック
  const user = await getUser(interaction.user.id);
  let autoChecked = new Set<string>();
  if (user?.atcoderId) {
    try {
      const accepted = await fetchAcceptedProblems(user.atcoderId, contestId, contest.start_epoch_second);
      autoChecked = new Set(accepted);
    } catch (err) {
      console.error(`[report] fetchAcceptedProblems failed:`, err);
    }
  }

  const contestStartDate = new Date(contest.start_epoch_second * 1000)
    .toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' }); // YYYY-MM-DD

  const session: ReportSession = {
    mode: 'new',
    contestId: contest.id,
    contestName: contest.title,
    contestType,
    contestStartDate,
    problemLabels,
    selected: autoChecked,
    comment: '',
    image: pendingImages.get(interaction.user.id),
  };
  pendingImages.delete(interaction.user.id);
  sessions.set(interaction.user.id, session);

  await interaction.editReply(buildProblemSelectionMessage(session));
}

// 投稿の「修正」ボタン：本人だけが、自分にだけ見える画面で解いた問題・感想を修正できる
async function startEdit(interaction: ButtonInteraction, reportId: string): Promise<void> {
  const report = await findReportById(reportId);
  if (!report) {
    await interaction.reply({ content: '報告が見つかりませんでした（削除された可能性があります）。', flags: MessageFlags.Ephemeral });
    return;
  }
  if (report.discordUserId !== interaction.user.id) {
    await interaction.reply({ content: '自分の報告だけ修正できます。', flags: MessageFlags.Ephemeral });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const fetched = await fetchProblemIds(report.contestId).catch(() => [] as string[]);
  const baseLabels = fetched.length > 0 ? fetched : DEFAULT_PROBLEM_LABELS;
  // 問題一覧にない解答済み問題（手入力など）も選択肢に残す
  const problemLabels = [...baseLabels, ...report.solvedProblems.filter(l => !baseLabels.includes(l))];

  const session: ReportSession = {
    mode: 'edit',
    reportId: report.id,
    contestId: report.contestId,
    contestName: report.contestName,
    contestType: report.contestType,
    contestStartDate: report.contestStartDate,
    problemLabels,
    selected: new Set(report.solvedProblems),
    comment: report.comment,
    target: { channelId: interaction.channelId, messageId: interaction.message.id },
  };
  sessions.set(interaction.user.id, session);

  await interaction.editReply(buildProblemSelectionMessage(session));
}

function buildProblemSelectionMessage(session: ReportSession) {
  const { problemLabels, selected } = session;
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];

  // 問題ボタン（1行に最大5個）
  for (let i = 0; i < problemLabels.length; i += 5) {
    const row = new ActionRowBuilder<ButtonBuilder>();
    for (const label of problemLabels.slice(i, i + 5)) {
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`report:toggle:${label}`)
          .setLabel(label)
          .setStyle(selected.has(label) ? ButtonStyle.Success : ButtonStyle.Secondary)
      );
    }
    rows.push(row);
  }

  // 感想 + 送信ボタン行
  const actionRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('report:comment')
      .setLabel('感想を入力')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('report:submit')
      .setLabel(session.mode === 'edit' ? '更新' : '送信')
      .setStyle(ButtonStyle.Danger),
  );
  rows.push(actionRow);

  const checkedList = problemLabels.filter(l => selected.has(l)).join(', ') || 'なし';
  const lines = session.mode === 'edit'
    ? [`**${session.contestName}** の報告を修正します。`]
    : [`**${session.contestName}** に参加した問題を選択してください。`];
  lines.push(`現在の選択: ${checkedList}`);
  if (session.mode === 'edit' && session.comment) lines.push(`現在の感想: 「${session.comment}」`);
  return {
    content: lines.join('\n'),
    components: rows,
  };
}

async function handleButton(interaction: ButtonInteraction): Promise<void> {
  const [, action, param] = interaction.customId.split(':');

  if (action === 'toggle') {
    const session = sessions.get(interaction.user.id);
    if (!session) {
      await interaction.reply({ content: 'セッションが切れました。もう一度 /report を実行してください。', ephemeral: true });
      return;
    }
    if (session.selected.has(param)) {
      session.selected.delete(param);
    } else {
      session.selected.add(param);
    }
    await interaction.update(buildProblemSelectionMessage(session));
    return;
  }

  if (action === 'comment') {
    const commentInput = new TextInputBuilder()
      .setCustomId('comment_input')
      .setLabel('感想')
      .setStyle(TextInputStyle.Short)
      .setRequired(false)
      .setMaxLength(200);
    // 修正時は既存の感想を初期値にする
    const currentComment = sessions.get(interaction.user.id)?.comment;
    if (currentComment) commentInput.setValue(currentComment);

    const modal = new ModalBuilder()
      .setCustomId('report:comment_modal')
      .setTitle('一言感想（任意）')
      .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(commentInput));
    await interaction.showModal(modal);
    return;
  }

  if (action === 'submit') {
    await submitReport(interaction, sessions.get(interaction.user.id)?.comment ?? '');
    return;
  }

  if (action === 'edit') {
    await startEdit(interaction, param);
    return;
  }
}

async function handleModalSubmit(interaction: ModalSubmitInteraction): Promise<void> {
  const [, action] = interaction.customId.split(':');
  if (action !== 'comment_modal') return;

  const comment = interaction.fields.getTextInputValue('comment_input').trim();
  await submitReport(interaction, comment);
}

async function submitReport(
  interaction: ButtonInteraction | ModalSubmitInteraction,
  comment: string,
): Promise<void> {
  const session = sessions.get(interaction.user.id);
  if (!session) {
    await interaction.reply({ content: 'セッションが切れました。もう一度 /report を実行してください。', ephemeral: true });
    return;
  }

  sessions.delete(interaction.user.id);

  const solvedProblems = session.problemLabels.filter(l => session.selected.has(l));
  const displayName = getMemberDisplayName(interaction);

  // 修正ボタンからは報告 ID で、/report からは同じコンテストへの既存報告を探す（あれば上書き）
  const existing = session.mode === 'edit' && session.reportId
    ? await findReportById(session.reportId)
    : await findReport(interaction.user.id, session.contestId);

  const record = {
    id: existing?.id ?? uuidv4(),
    discordUserId: interaction.user.id,
    discordDisplayName: displayName,
    contestId: session.contestId,
    contestName: session.contestName,
    contestType: session.contestType,
    contestStartDate: session.contestStartDate,
    solvedProblems,
    comment,
    reportedAt: new Date().toISOString(),
  };

  await upsertReport(record);

  const post = buildReportPost({
    reportId: record.id,
    userId: interaction.user.id,
    displayName,
    avatarURL: getMemberAvatarURL(interaction),
    contestName: session.contestName,
    solvedProblems,
    comment,
  });

  const doneMessage = existing ? '報告を更新しました！' : '報告を受け付けました！';
  if (interaction.isButton()) {
    await interaction.update({ content: doneMessage, components: [] });
  } else {
    await interaction.reply({ content: doneMessage, flags: MessageFlags.Ephemeral });
  }

  const target = session.target
    ?? (existing?.channelId && existing.messageId
      ? { channelId: existing.channelId, messageId: existing.messageId }
      : undefined);
  await publishReport(interaction, record.id, target, post, session.image);
}

export function buildReportPost(params: {
  reportId: string;
  userId: string;
  displayName: string;
  avatarURL: string;
  contestName: string;
  solvedProblems: string[];
  comment: string;
}) {
  const { solvedProblems, comment } = params;
  const solvedText = solvedProblems.length > 0
    ? `${solvedProblems.join(', ')}（${solvedProblems.length}完）`
    : 'なし';

  const lines = [
    `🎉 **${params.contestName}** に参加！`,
    `✅ 解いた問題: ${solvedText}`,
  ];
  if (comment) lines.push(`💬「${comment}」`);

  const embed = new EmbedBuilder()
    .setAuthor({ name: params.displayName, iconURL: params.avatarURL })
    .setDescription(lines.join('\n'))
    .setColor(colorFromUserId(params.userId));

  const editRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`report:edit:${params.reportId}`)
      .setLabel('修正')
      .setEmoji('✏️')
      .setStyle(ButtonStyle.Secondary),
  );

  return { embeds: [embed], components: [editRow] };
}

// 既存の投稿があれば書き換え、なければ（削除済みも含む）新しく投稿して、投稿先を保存する
async function publishReport(
  interaction: ButtonInteraction | ModalSubmitInteraction,
  reportId: string,
  target: { channelId: string; messageId: string } | undefined,
  post: ReturnType<typeof buildReportPost>,
  image: ReportImage | undefined,
): Promise<void> {
  // 添付 URL は期限付きなので、Bot がダウンロードして投稿に添付し直す
  const files = image ? [new AttachmentBuilder(image.url, { name: image.name })] : undefined;

  if (target) {
    try {
      const channel = await interaction.client.channels.fetch(target.channelId);
      if (channel?.isTextBased()) {
        // 新しい画像があれば差し替え、なければ attachments を指定せず既存の画像を残す
        await channel.messages.edit(target.messageId, files ? { ...post, files, attachments: [] } : post);
        await setReportMessage(reportId, target.channelId, target.messageId);
        return;
      }
    } catch (err) {
      console.error('[report] 既存の投稿を書き換えられなかったため、新しく投稿します:', err);
    }
  }

  const message = await (interaction.channel as GuildTextBasedChannel).send(files ? { ...post, files } : post);
  await setReportMessage(reportId, message.channelId, message.id);
}
