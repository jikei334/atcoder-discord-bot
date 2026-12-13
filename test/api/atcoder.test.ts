import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Contest } from '../../src/api/atcoder';

// atcoder.ts はモジュール内にキャッシュを持つため、テストごとに読み込み直す
async function loadModule() {
  vi.resetModules();
  return import('../../src/api/atcoder');
}

const NOW = Date.parse('2026-12-05T00:00:00Z');
const DAY = 24 * 60 * 60;
const nowSec = NOW / 1000;

function contest(id: string, startOffsetDays: number, durationSec = 100 * 60, title = id.toUpperCase()): Contest {
  return { id, title, start_epoch_second: nowSec + startOffsetDays * DAY, duration_second: durationSec, rate_change: '-' };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/html' } });
}

// atcoder.jp のコンテスト一覧テーブルの1行（必要な部分のみ）
function atcoderRow(id: string, title: string, start: string, duration: string): string {
  return `<tr>
    <td class="text-center"><a href="http://www.timeanddate.com/" target="blank"><time class='fixtime fixtime-full'>${start}</time></a></td>
    <td><a href="/contests/${id}">${title}</a></td>
    <td class="text-center">${duration}</td>
  </tr>`;
}

type Route = (url: string) => Response | Promise<Response>;

function stubFetch(routes: Record<string, Route>) {
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    for (const [prefix, handler] of Object.entries(routes)) {
      if (url.startsWith(prefix)) return handler(url);
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const KENKOOOO_CONTESTS = 'https://kenkoooo.com/atcoder/resources/contests.json';
const KENKOOOO_CONTEST_PROBLEM = 'https://kenkoooo.com/atcoder/resources/contest-problem.json';
const KENKOOOO_SUBMISSIONS = 'https://kenkoooo.com/atcoder/atcoder-api/v3/user/submissions';
const ATCODER_CONTESTS_PAGE = 'https://atcoder.jp/contests/?lang=ja';
const ATCODER_ARCHIVE = 'https://atcoder.jp/contests/archive';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('detectContestType', () => {
  it.each([
    ['abc400', 'ABC'],
    ['ABC400', 'ABC'],
    ['arc200', 'ARC'],
    ['agc070', 'AGC'],
    ['awc0001', 'AWC'],
    ['adt_all_20261204_2', null],
    ['joi2027yo2', null],
  ])('%s → %s', async (id, expected) => {
    const { detectContestType } = await loadModule();
    expect(detectContestType(contest(id, 0))).toBe(expected);
  });

  it('AHC は 1日未満なら AHC-Short、1日以上なら AHC-Long', async () => {
    const { detectContestType } = await loadModule();
    expect(detectContestType(contest('ahc050', 0, 4 * 3600))).toBe('AHC-Short');
    expect(detectContestType(contest('ahc051', 0, DAY - 1))).toBe('AHC-Short');
    expect(detectContestType(contest('ahc052', 0, DAY))).toBe('AHC-Long');
    expect(detectContestType(contest('ahc053', 0, 10 * DAY))).toBe('AHC-Long');
  });
});

describe('fetchRecentContests', () => {
  it('過去2週間〜今後1週間のコンテストに絞り込む', async () => {
    stubFetch({
      [KENKOOOO_CONTESTS]: () => jsonResponse([
        contest('abc480', -20),            // 2週間より前に終了 → 除外
        contest('abc481', -13),            // 対象
        contest('abc482', 6),              // 対象
        contest('abc483', 8),              // 1週間より先に開始 → 除外
        contest('ahc060', -20, 10 * DAY),  // 開始は古いが終了が2週間以内 → 対象
      ]),
      [ATCODER_CONTESTS_PAGE]: () => htmlResponse(''),
      [ATCODER_ARCHIVE]: () => htmlResponse(''),
    });
    const { fetchRecentContests } = await loadModule();

    const ids = (await fetchRecentContests()).map(c => c.id).sort();
    expect(ids).toEqual(['abc481', 'abc482', 'ahc060']);
  });

  it('30日を超える常設コンテストは除外する', async () => {
    stubFetch({
      [KENKOOOO_CONTESTS]: () => jsonResponse([
        { id: 'adt_top', title: 'AtCoder Daily Training', start_epoch_second: 0, duration_second: 3153600000, rate_change: '-' },
        contest('practice2', -60, 365 * DAY),
      ]),
      [ATCODER_CONTESTS_PAGE]: () => htmlResponse(''),
      [ATCODER_ARCHIVE]: () => htmlResponse(''),
    });
    const { fetchRecentContests } = await loadModule();

    expect(await fetchRecentContests()).toEqual([]);
  });

  it('kenkoooo にないコンテストを atcoder.jp から補完し、重複は kenkoooo を優先する', async () => {
    stubFetch({
      [KENKOOOO_CONTESTS]: () => jsonResponse([contest('abc486', -1, 100 * 60, 'kenkoooo title')]),
      [ATCODER_CONTESTS_PAGE]: () => htmlResponse(`<table>
        ${atcoderRow('abc486', 'atcoder.jp title', '2026-12-04 21:00:00+0900', '01:40')}
        ${atcoderRow('ahc075', 'AtCoder Heuristic Contest 075', '2026-12-06 19:00:00+0900', '04:00')}
      </table>`),
      [ATCODER_ARCHIVE]: () => htmlResponse(`<table>
        ${atcoderRow('awc0210', 'AtCoder Weekday Contest 0210', '2026-12-03 18:00:00+0900', '01:30')}
      </table>`),
    });
    const { fetchRecentContests } = await loadModule();

    const byId = new Map((await fetchRecentContests()).map(c => [c.id, c]));
    expect([...byId.keys()].sort()).toEqual(['abc486', 'ahc075', 'awc0210']);
    expect(byId.get('abc486')!.title).toBe('kenkoooo title');
    expect(byId.get('ahc075')).toEqual({
      id: 'ahc075',
      title: 'AtCoder Heuristic Contest 075',
      start_epoch_second: Date.parse('2026-12-06T10:00:00Z') / 1000,
      duration_second: 4 * 3600,
      rate_change: '-',
    });
    expect(byId.get('awc0210')!.duration_second).toBe(90 * 60);
  });

  it('atcoder.jp の取得に失敗しても kenkoooo の結果を返す', async () => {
    stubFetch({
      [KENKOOOO_CONTESTS]: () => jsonResponse([contest('abc486', -1)]),
      [ATCODER_CONTESTS_PAGE]: () => { throw new Error('network error'); },
      [ATCODER_ARCHIVE]: () => htmlResponse('', 503),
    });
    const { fetchRecentContests } = await loadModule();

    expect((await fetchRecentContests()).map(c => c.id)).toEqual(['abc486']);
  });

  it('kenkoooo の取得に失敗したらエラーにする', async () => {
    stubFetch({
      [KENKOOOO_CONTESTS]: () => jsonResponse({}, 500),
      [ATCODER_CONTESTS_PAGE]: () => htmlResponse(''),
      [ATCODER_ARCHIVE]: () => htmlResponse(''),
    });
    const { fetchRecentContests } = await loadModule();

    await expect(fetchRecentContests()).rejects.toThrow('コンテスト一覧の取得に失敗しました: 500');
  });

  it('10分間はキャッシュを使い、それを過ぎたら再取得する', async () => {
    const fetchMock = stubFetch({
      [KENKOOOO_CONTESTS]: () => jsonResponse([contest('abc486', -1)]),
      [ATCODER_CONTESTS_PAGE]: () => htmlResponse(''),
      [ATCODER_ARCHIVE]: () => htmlResponse(''),
    });
    const { fetchRecentContests } = await loadModule();
    const kenkooooCalls = () => fetchMock.mock.calls.filter(([url]) => String(url) === KENKOOOO_CONTESTS).length;

    await fetchRecentContests();
    await fetchRecentContests();
    expect(kenkooooCalls()).toBe(1);

    vi.setSystemTime(NOW + 10 * 60 * 1000 + 1);
    await fetchRecentContests();
    expect(kenkooooCalls()).toBe(2);
  });
});

describe('fetchProblemIds', () => {
  it('kenkoooo の contest-problem から問題ラベルを取得してソートする', async () => {
    stubFetch({
      [KENKOOOO_CONTEST_PROBLEM]: () => jsonResponse([
        { contest_id: 'abc486', problem_id: 'abc486_c' },
        { contest_id: 'abc486', problem_id: 'abc486_a' },
        { contest_id: 'abc486', problem_id: 'abc486_b' },
        { contest_id: 'abc485', problem_id: 'abc485_a' },
      ]),
    });
    const { fetchProblemIds } = await loadModule();

    expect(await fetchProblemIds('abc486')).toEqual(['A', 'B', 'C']);
  });

  it('kenkoooo にない場合は atcoder.jp のタスクページから取得する', async () => {
    const fetchMock = stubFetch({
      [KENKOOOO_CONTEST_PROBLEM]: () => jsonResponse([]),
      'https://atcoder.jp/contests/awc0210/tasks': () => htmlResponse(`
        <a href="/contests/awc0210/tasks/awc0210_b">B</a>
        <a href="/contests/awc0210/tasks/awc0210_a">A</a>
        <a href="/contests/awc0210/tasks/awc0210_a">Problem A</a>
      `),
    });
    const { fetchProblemIds } = await loadModule();

    expect(await fetchProblemIds('awc0210')).toEqual(['A', 'B']);
    expect(fetchMock).toHaveBeenCalledWith('https://atcoder.jp/contests/awc0210/tasks', expect.anything());
  });

  it('どちらからも取得できなければ空配列', async () => {
    stubFetch({
      [KENKOOOO_CONTEST_PROBLEM]: () => jsonResponse({}, 500),
      'https://atcoder.jp/contests/abc999/tasks': () => htmlResponse('', 404),
    });
    const { fetchProblemIds } = await loadModule();

    expect(await fetchProblemIds('abc999')).toEqual([]);
  });
});

describe('fetchAcceptedProblems', () => {
  it('指定コンテストの AC 済み問題だけを重複なく返す', async () => {
    const fetchMock = stubFetch({
      [KENKOOOO_SUBMISSIONS]: () => jsonResponse([
        { id: 1, epoch_second: 0, problem_id: 'abc486_a', contest_id: 'abc486', user_id: 'jikei', result: 'AC' },
        { id: 2, epoch_second: 0, problem_id: 'abc486_a', contest_id: 'abc486', user_id: 'jikei', result: 'AC' },
        { id: 3, epoch_second: 0, problem_id: 'abc486_b', contest_id: 'abc486', user_id: 'jikei', result: 'WA' },
        { id: 4, epoch_second: 0, problem_id: 'abc486_c', contest_id: 'abc486', user_id: 'jikei', result: 'AC' },
        { id: 5, epoch_second: 0, problem_id: 'abc485_d', contest_id: 'abc485', user_id: 'jikei', result: 'AC' },
      ]),
    });
    const { fetchAcceptedProblems } = await loadModule();

    expect((await fetchAcceptedProblems('jikei', 'abc486', 1764932400)).sort()).toEqual(['A', 'C']);
    expect(String(fetchMock.mock.calls[0][0])).toBe(`${KENKOOOO_SUBMISSIONS}?user=jikei&from_second=1764932400`);
  });

  it('API がエラーなら空配列', async () => {
    stubFetch({ [KENKOOOO_SUBMISSIONS]: () => jsonResponse({}, 500) });
    const { fetchAcceptedProblems } = await loadModule();

    expect(await fetchAcceptedProblems('jikei', 'abc486', 0)).toEqual([]);
  });
});

describe('Daily Training など問題を使い回すコンテスト', () => {
  // 2026/12/11 の ADT（kenkoooo の実データより抜粋）
  const adtProblems = [
    { contest_id: 'adt_all_20261211_2', problem_id: 'abc242_d', problem_index: 'G' },
    { contest_id: 'adt_all_20261211_2', problem_id: 'abc302_c', problem_index: 'E' },
    { contest_id: 'adt_all_20261211_2', problem_id: 'abc326_a', problem_index: 'B' },
    { contest_id: 'adt_all_20261211_2', problem_id: 'abc408_a', problem_index: 'A' },
    { contest_id: 'adt_all_20261211_2', problem_id: 'abc418_e', problem_index: 'H' },
    // 元の ABC 側の行（ラベルは元のコンテストのもの）
    { contest_id: 'abc408', problem_id: 'abc408_a', problem_index: 'A' },
    { contest_id: 'abc326', problem_id: 'abc326_a', problem_index: 'A' },
  ];

  it('isDailyTraining は adt_ で始まるコンテスト', async () => {
    const { isDailyTraining } = await loadModule();
    expect(isDailyTraining(contest('adt_all_20261211_2', 0))).toBe(true);
    expect(isDailyTraining(contest('adt_top', 0))).toBe(true);
    expect(isDailyTraining(contest('abc486', 0))).toBe(false);
  });

  it('問題ラベルは問題 ID の末尾ではなく problem_index（ADT 上のラベル）を使う', async () => {
    stubFetch({ [KENKOOOO_CONTEST_PROBLEM]: () => jsonResponse(adtProblems) });
    const { fetchProblemIds } = await loadModule();

    expect(await fetchProblemIds('adt_all_20261211_2')).toEqual(['A', 'B', 'E', 'G', 'H']);
  });

  it('通常のコンテストは従来どおり問題 ID の末尾を使う（Ex 問題も H のまま）', async () => {
    stubFetch({
      [KENKOOOO_CONTEST_PROBLEM]: () => jsonResponse([
        { contest_id: 'abc233', problem_id: 'abc233_g', problem_index: 'G' },
        { contest_id: 'abc233', problem_id: 'abc233_h', problem_index: 'Ex' },
      ]),
    });
    const { fetchProblemIds } = await loadModule();

    expect(await fetchProblemIds('abc233')).toEqual(['G', 'H']);
  });

  it('AC 済み問題も ADT 上のラベルに変換する', async () => {
    stubFetch({
      [KENKOOOO_CONTEST_PROBLEM]: () => jsonResponse(adtProblems),
      [KENKOOOO_SUBMISSIONS]: () => jsonResponse([
        { id: 1, epoch_second: 0, problem_id: 'abc408_a', contest_id: 'adt_all_20261211_2', user_id: 'jikei', result: 'AC' },
        { id: 2, epoch_second: 0, problem_id: 'abc326_a', contest_id: 'adt_all_20261211_2', user_id: 'jikei', result: 'AC' },
        { id: 3, epoch_second: 0, problem_id: 'abc418_e', contest_id: 'adt_all_20261211_2', user_id: 'jikei', result: 'AC' },
        { id: 4, epoch_second: 0, problem_id: 'abc302_c', contest_id: 'adt_all_20261211_2', user_id: 'jikei', result: 'WA' },
      ]),
    });
    const { fetchAcceptedProblems } = await loadModule();

    expect((await fetchAcceptedProblems('jikei', 'adt_all_20261211_2', 0)).sort()).toEqual(['A', 'B', 'H']);
  });

  it('contest-problem.json は 10 分間キャッシュする', async () => {
    const fetchMock = stubFetch({ [KENKOOOO_CONTEST_PROBLEM]: () => jsonResponse(adtProblems) });
    const { fetchProblemIds } = await loadModule();
    const calls = () => fetchMock.mock.calls.filter(([url]) => String(url) === KENKOOOO_CONTEST_PROBLEM).length;

    await fetchProblemIds('adt_all_20261211_2');
    await fetchProblemIds('abc408');
    expect(calls()).toBe(1);

    vi.setSystemTime(NOW + 10 * 60 * 1000 + 1);
    await fetchProblemIds('abc408');
    expect(calls()).toBe(2);
  });
});
