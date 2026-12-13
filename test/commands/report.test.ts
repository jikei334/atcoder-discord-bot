import { describe, expect, it } from 'vitest';
import { buildReportPost, splitContestsForSelect, validateReportImage } from '../../src/commands/report';
import type { Contest } from '../../src/api/atcoder';

const base = {
  reportId: '7d1f3c2e-1111-2222-3333-444455556666',
  userId: '123456789012345678',
  displayName: 'Server Nick',
  avatarURL: 'https://cdn.example.com/member.png',
  contestName: 'ABC486',
};

describe('buildReportPost', () => {
  it('解いた問題・感想を Embed にまとめる', () => {
    const post = buildReportPost({ ...base, solvedProblems: ['A', 'B', 'C', 'D'], comment: 'Dまで順調だった' });
    const embed = post.embeds[0].toJSON();

    expect(embed.author).toEqual({ name: 'Server Nick', icon_url: 'https://cdn.example.com/member.png' });
    expect(embed.description).toBe([
      '🎉 **ABC486** に参加！',
      '✅ 解いた問題: A, B, C, D（4完）',
      '💬「Dまで順調だった」',
    ].join('\n'));
  });

  it('解いた問題がなければ「なし」、感想がなければ感想行を出さない', () => {
    const post = buildReportPost({ ...base, solvedProblems: [], comment: '' });
    expect(post.embeds[0].toJSON().description).toBe('🎉 **ABC486** に参加！\n✅ 解いた問題: なし');
  });

  it('報告 ID 付きの「修正」ボタンを付ける', () => {
    const post = buildReportPost({ ...base, solvedProblems: ['A'], comment: '' });
    const [button] = post.components[0].toJSON().components;

    expect(button).toMatchObject({ custom_id: `report:edit:${base.reportId}`, label: '修正' });
    // customId は 100 文字まで
    expect(`report:edit:${base.reportId}`.length).toBeLessThanOrEqual(100);
  });

  it('同じユーザーなら毎回同じ色になる', () => {
    const a = buildReportPost({ ...base, solvedProblems: [], comment: '' }).embeds[0].toJSON().color;
    const b = buildReportPost({ ...base, solvedProblems: ['A'], comment: 'x' }).embeds[0].toJSON().color;
    expect(a).toBe(b);
  });
});

describe('validateReportImage', () => {
  const MB = 1024 * 1024;

  it.each(['image/gif', 'image/png', 'image/jpeg', 'image/webp'])('%s は添付できる', contentType => {
    expect(validateReportImage({ contentType, size: 1 * MB })).toBeNull();
  });

  it.each([['video/mp4'], ['application/pdf'], ['text/plain'], [null]])('%s は添付できない', contentType => {
    expect(validateReportImage({ contentType, size: 1 * MB })).toBe('添付できるのは画像（GIF・PNG・JPEG など）だけです。');
  });

  it('10MB ちょうどまでは添付でき、超えるとエラー', () => {
    expect(validateReportImage({ contentType: 'image/gif', size: 10 * MB })).toBeNull();
    expect(validateReportImage({ contentType: 'image/gif', size: 10 * MB + 1 })).toBe('添付できる画像は 10MB までです。');
  });
});

describe('splitContestsForSelect', () => {
  const NOW = 1_000_000_000;
  const HOUR = 3600;
  const c = (id: string, endOffsetHours: number): Contest => ({
    id, title: id, start_epoch_second: NOW + (endOffsetHours - 1) * HOUR, duration_second: HOUR, rate_change: '-',
  });

  it('Daily Training は通常の候補から外し、別にまとめる', () => {
    const { main, dailyTraining } = splitContestsForSelect([
      c('abc486', -24), c('adt_easy_1', -2), c('arc234', -48), c('adt_all_1', -1),
    ], NOW);

    expect(main.map(x => x.id)).toEqual(['abc486', 'arc234']);
    expect(dailyTraining.map(x => x.id)).toEqual(['adt_all_1', 'adt_easy_1']);
  });

  it('ADT が多くても通常のコンテストが押し出されない（通常 24 件 + ADT 1 項目で上限 25）', () => {
    const adts = Array.from({ length: 40 }, (_, i) => c(`adt_all_${i}`, -(i + 1)));
    const others = Array.from({ length: 30 }, (_, i) => c(`abc${500 - i}`, -(i + 1) * 24));
    const { main, dailyTraining } = splitContestsForSelect([...adts, ...others], NOW);

    expect(main).toHaveLength(24);
    expect(main[0].id).toBe('abc500'); // 終了が新しい順
    expect(dailyTraining).toHaveLength(25);
    expect(dailyTraining[0].id).toBe('adt_all_0');
  });

  it('ADT がなければ通常のコンテストを 25 件まで出す', () => {
    const others = Array.from({ length: 30 }, (_, i) => c(`abc${500 - i}`, -(i + 1) * 24));
    const { main, dailyTraining } = splitContestsForSelect(others, NOW);

    expect(main).toHaveLength(25);
    expect(dailyTraining).toEqual([]);
  });

  it('終了済みを新しい順、その後に開催中・開催予定を終了が近い順', () => {
    const { main } = splitContestsForSelect([c('future2', 48), c('past2', -48), c('future1', 2), c('past1', -2)], NOW);
    expect(main.map(x => x.id)).toEqual(['past1', 'past2', 'future1', 'future2']);
  });
});
