import { describe, expect, it } from 'vitest';
import type { BaseInteraction } from 'discord.js';
import { getMemberAvatarURL, getMemberDisplayName } from '../../src/lib/discord';

const user = {
  displayName: 'Account Name',
  displayAvatarURL: () => 'https://cdn.example.com/user.png',
};

// ギルドがキャッシュされている場合（member は GuildMember）
function cachedInteraction(member: { displayName: string; displayAvatarURL: () => string }): BaseInteraction {
  return { inCachedGuild: () => true, member, user } as unknown as BaseInteraction;
}

// ギルドがキャッシュされていない、または DM の場合（member は API の生データか null）
function uncachedInteraction(member: { nick?: string | null } | null): BaseInteraction {
  return { inCachedGuild: () => false, member, user } as unknown as BaseInteraction;
}

describe('getMemberDisplayName', () => {
  it('キャッシュ済みギルドではメンバーの表示名（サーバーのニックネーム）を使う', () => {
    const interaction = cachedInteraction({ displayName: 'Server Nick', displayAvatarURL: () => '' });
    expect(getMemberDisplayName(interaction)).toBe('Server Nick');
  });

  it('未キャッシュのギルドでは API データのニックネームを使う', () => {
    expect(getMemberDisplayName(uncachedInteraction({ nick: 'Server Nick' }))).toBe('Server Nick');
  });

  it('ニックネームがなければアカウントの表示名を使う', () => {
    expect(getMemberDisplayName(uncachedInteraction({ nick: null }))).toBe('Account Name');
    expect(getMemberDisplayName(uncachedInteraction({}))).toBe('Account Name');
  });

  it('DM（member なし）ではアカウントの表示名を使う', () => {
    expect(getMemberDisplayName(uncachedInteraction(null))).toBe('Account Name');
  });
});

describe('getMemberAvatarURL', () => {
  it('キャッシュ済みギルドではメンバーのアバター（サーバー専用アバター）を使う', () => {
    const interaction = cachedInteraction({ displayName: '', displayAvatarURL: () => 'https://cdn.example.com/member.png' });
    expect(getMemberAvatarURL(interaction)).toBe('https://cdn.example.com/member.png');
  });

  it('それ以外はアカウントのアバターを使う', () => {
    expect(getMemberAvatarURL(uncachedInteraction(null))).toBe('https://cdn.example.com/user.png');
  });
});
