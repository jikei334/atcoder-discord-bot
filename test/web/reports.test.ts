import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../../src/data/db', () => ({ getPool: () => ({ query }) }));

import { app } from '../../src/web/app';

const SECRET = 'test-secret';
const USER = { userId: 'user-1', displayName: 'Alice', avatarUrl: 'https://example.com/a.png' };

function authCookie(user = USER): string {
  return `token=${jwt.sign(user, SECRET)}`;
}

const dbRow = {
  id: 'r1',
  discord_user_id: 'user-1',
  discord_display_name: 'Alice',
  contest_id: 'abc486',
  contest_name: 'ABC486',
  contest_type: 'ABC',
  contest_start_date: '2026-12-04',
  solved_problems: ['A', 'B', 'C'],
  comment: 'good',
  reported_at: '2026-12-04T13:00:00.000Z',
};

const validInput = {
  contestName: 'ABC486',
  contestId: 'abc486',
  contestType: 'ABC',
  contestStartDate: '2026-12-04',
  solvedProblems: ['A', 'B'],
  comment: '  楽しかった  ',
};

beforeAll(() => {
  process.env.SESSION_SECRET = SECRET;
});

beforeEach(() => {
  query.mockReset();
  query.mockResolvedValue({ rows: [] });
});

describe('認証', () => {
  it.each([
    ['GET', '/api/reports'],
    ['POST', '/api/reports'],
    ['DELETE', '/api/reports/r1'],
  ])('%s %s は cookie がなければ 401', async (method, path) => {
    const res = await request(app)[method.toLowerCase() as 'get' | 'post' | 'delete'](path);
    expect(res.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it('署名が不正なトークンは 401', async () => {
    const forged = jwt.sign(USER, 'wrong-secret');
    const res = await request(app).get('/api/reports').set('Cookie', `token=${forged}`);
    expect(res.status).toBe(401);
  });

  it('GET /api/me はトークンのユーザー情報を返す', async () => {
    const res = await request(app).get('/api/me').set('Cookie', authCookie());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject(USER);
  });
});

describe('GET /api/reports', () => {
  it('ログインユーザーの報告だけを取得してキャメルケースで返す', async () => {
    query.mockResolvedValue({ rows: [dbRow] });

    const res = await request(app).get('/api/reports').set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(res.body).toEqual([{
      id: 'r1',
      discordUserId: 'user-1',
      discordDisplayName: 'Alice',
      contestId: 'abc486',
      contestName: 'ABC486',
      contestType: 'ABC',
      contestStartDate: '2026-12-04',
      solvedProblems: ['A', 'B', 'C'],
      comment: 'good',
      reportedAt: '2026-12-04T13:00:00.000Z',
      channelId: null,
      messageId: null,
    }]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('WHERE discord_user_id = $1'), ['user-1']);
  });

  it('DB エラー時は 500', async () => {
    query.mockRejectedValue(new Error('db down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await request(app).get('/api/reports').set('Cookie', authCookie());

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });
});

describe('POST /api/reports', () => {
  it('報告を upsert し、ユーザー ID と表示名はトークンから取る', async () => {
    const res = await request(app)
      .post('/api/reports')
      .set('Cookie', authCookie())
      .send({ ...validInput, discordUserId: 'someone-else' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(query).toHaveBeenCalledTimes(1);

    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('ON CONFLICT (discord_user_id, contest_id) DO UPDATE');
    expect(params).toEqual([
      expect.any(String),
      'user-1',
      'Alice',
      'abc486',
      'ABC486',
      'ABC',
      '2026-12-04',
      ['A', 'B'],
      '楽しかった',
      expect.any(String),
    ]);
  });

  it.each([undefined, '', 'XYZ', 'abc'])('種別が不正（%s）なら 400', async contestType => {
    const res = await request(app)
      .post('/api/reports')
      .set('Cookie', authCookie())
      .send({ ...validInput, contestType });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: '種別が不正です' });
    expect(query).not.toHaveBeenCalled();
  });

  it('コンテスト ID が空なら manual- ID を採番し、名前にも使う', async () => {
    await request(app)
      .post('/api/reports')
      .set('Cookie', authCookie())
      .send({ ...validInput, contestId: '  ', contestName: '' });

    const params = query.mock.calls[0][1];
    expect(params[3]).toMatch(/^manual-[0-9a-f-]{36}$/);
    expect(params[4]).toBe(params[3]);
  });

  it('日付が YYYY-MM-DD 形式でなければ今日の日付にする', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-05T03:00:00Z'));
    try {
      await request(app)
        .post('/api/reports')
        .set('Cookie', authCookie())
        .send({ ...validInput, contestStartDate: '2026/12/04' });
    } finally {
      vi.useRealTimers();
    }

    expect(query.mock.calls[0][1][6]).toBe('2026-12-05');
  });

  it('解いた問題・感想が未指定なら空で保存する', async () => {
    await request(app)
      .post('/api/reports')
      .set('Cookie', authCookie())
      .send({ contestId: 'abc486', contestType: 'ABC', contestStartDate: '2026-12-04' });

    const params = query.mock.calls[0][1];
    expect(params[7]).toEqual([]);
    expect(params[8]).toBe('');
  });
});

describe('DELETE /api/reports/:id', () => {
  it('自分の報告に限定して削除する', async () => {
    const res = await request(app).delete('/api/reports/r1').set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(query).toHaveBeenCalledWith(
      'DELETE FROM reports WHERE id = $1 AND discord_user_id = $2',
      ['r1', 'user-1'],
    );
  });
});
