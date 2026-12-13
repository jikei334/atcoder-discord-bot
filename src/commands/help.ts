import { Interaction, MessageFlags, SlashCommandBuilder } from 'discord.js';

export const data = new SlashCommandBuilder()
  .setName('help')
  .setDescription('Bot の使い方を表示します');

export async function execute(interaction: Interaction): Promise<void> {
  if (!interaction.isChatInputCommand()) return;

  const content = [
    '## AtCoder Bot の使い方',
    '',
    '### `/register <atcoder_id>`',
    'AtCoder ID を登録します。登録しておくと `/report` でコンテストの解答状況が自動補完されます。',
    '',
    '### `/report`',
    'コンテスト参加を報告します。',
    '1. 直近のコンテスト一覧から参加したものを選択（Daily Training は「AtCoder Daily Training」から回を選択）',
    '2. 解いた問題をボタンで選択（登録済みなら AC 済みを自動チェック）',
    '3. 必要なら「感想を入力」で一言追加',
    '4. 「送信」でチャンネルに投稿',
    '> `/report 画像:` で GIF などの画像を 1 枚添付できます（10MB まで）。',
    '> 同じコンテストに再報告すると上書きされ、チャンネルの投稿も書き換わります。',
    '> 投稿の「✏️ 修正」ボタンからも、解いた問題・感想を修正できます（本人のみ）。',
    '',
    '### `/ranking`',
    '集計期間内の参加回数ランキングを表示します（自分にだけ見えます）。',
    '- アルゴリズム全体・ABC のみ・ヒューリスティックの 3 カテゴリを表示',
    '- 上位 3 人 ＋ 自分の順位を表示',
    '',
    '### `/mypage`',
    '参加記録の確認・追加ができる個人ページを開きます（自分にだけ見えます）。',
    '- Discord の `/report` に出ない過去のコンテスト結果も登録できます',
    '',
    '### `/export`',
    '参加データを CSV ファイルでダウンロードします。',
    '',
    '### `/setperiod`（管理者専用）',
    '集計期間の開始日を設定します。「管理者」ロールが必要です。',
  ].join('\n');

  await interaction.reply({ content, flags: MessageFlags.Ephemeral });
}
