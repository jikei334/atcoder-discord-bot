import { APIInteractionGuildMember, BaseInteraction } from 'discord.js';

// サーバーでのニックネームを優先し、なければアカウントの表示名を使う
export function getMemberDisplayName(interaction: BaseInteraction): string {
  if (interaction.inCachedGuild()) return interaction.member.displayName;
  // ギルドがキャッシュされていない場合は API の生データからニックネームを取る
  const member = interaction.member as APIInteractionGuildMember | null;
  return member?.nick ?? interaction.user.displayName;
}

// サーバー専用アバターを優先し、なければアカウントのアバターを使う
export function getMemberAvatarURL(interaction: BaseInteraction): string {
  if (interaction.inCachedGuild()) return interaction.member.displayAvatarURL();
  return interaction.user.displayAvatarURL();
}
