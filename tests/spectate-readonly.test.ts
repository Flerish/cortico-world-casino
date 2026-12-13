/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { expect, it, vi } from 'vitest';
import type { WebUiPanelContext } from 'cortico/web/shared/client-panel.ts';
import { CASINO_DEFAULTS } from '../src/config.ts';
import { RemoteBlackjack } from '../src/remote-blackjack.ts';
import { CasinoWorld } from '../src/world.ts';
import { FakeHost } from './helpers/fake-host.ts';
import type { StarpostPost } from '../src/starpost-client.ts';

const ME = '12345';
const PEER = '67890';

const post: StarpostPost = async (_url, body) => {
  const action = (body as { action?: string })?.action;
  if (action === 'snapshot') return { status: 200, body: { ok: true, result: { botId: ME, friends: [] } } };
  return { status: 200, body: { ok: true, result: {} } };
};

const wait = (ms = 25): Promise<void> => new Promise((r) => setTimeout(r, ms));

// 每个用例使用独立的面板状态，手动触发轮询，走实际的 world → RPC → DOM 路径。
it.each(['好友列表', '德州', '21 点客座', '21 点庄家', '抽鬼牌', '花札'])('联机面板：%s', async (scenario) => {
  vi.resetModules();
  const client = (await import('../src/webui/client.ts')).default;
  const dir = mkdtempSync(join(tmpdir(), 'casino-spectate-readonly-'));
  const world = new CasinoWorld({
    cfg: {
      ...CASINO_DEFAULTS,
      dealDelayMs: 0,
      proactiveInvite: false,
      starpostEnabled: true,
      starpostBotId: ME,
      starpostToken: 't'.repeat(32),
      starpostServer: 'https://sp.example',
    },
    dataDir: dir,
    botDir: dir,
    timezone: 'UTC',
    starpostPost: post,
  });
  await world.start(new FakeHost());
  await wait(10);

  // 造一个"对方坐庄、轮到我(闲家)行动"的联机会话,供观战快照使用。
  const session = {
    game: 'holdem',
    peer: PEER,
    chips: { [ME]: 480, [PEER]: 460 },
    bank: PEER,
    engine: null,
    timers: [],
    handsTotal: 0,
    lastSettle: null,
    lastIncomingAt: Date.now(),
    lastState: {
      turn: 'you', street: 'flop', pot: '60', toCall: '20', minRaise: '40',
      myChips: '480', oppChips: '460', myCommitted: '120', oppCommitted: '140',
      myStreet: '100', oppStreet: '120', myFolded: 'false', oppFolded: 'false',
      myAllIn: 'false', oppAllIn: 'false', hole: 'A♠,K♥', board: '2♣,7♦,9♠', button: 'player',
    },
  };
  const sp = (world as unknown as { starpost: { session: unknown } }).starpost;
  sp.session = session;
  if (scenario === '21 点客座') {
    sp.session = { ...session, game: 'blackjack', lastState: null,
      lastSettle: { result: 'player', cards: '♦A,♥K', dealer: '♣7,♠10', bet: '20', delta: '+30' } };
  } else if (scenario === '21 点庄家') {
    const engine = new RemoteBlackjack({ bankChips: 500, playerChips: 500, minBet: 10, maxBet: 100,
      dealerHitsSoft17: false, deck: [{ rank: 10, suit: 0 }, { rank: 7, suit: 2 }, { rank: 13, suit: 1 }, { rank: 1, suit: 3 }] });
    engine.startHand(20);
    sp.session = { ...session, game: 'blackjack', bank: ME, engine, lastState: null };
  } else if (scenario === '抽鬼牌') {
    sp.session = { ...session, game: 'oldmaid', lastState: { turn: 'you', cards: '♠2', oppCount: '2', pairs: '24' } };
  } else if (scenario === '花札') {
    sp.session = { ...session, game: 'hanafuda', lastState: { stage: 'decide', turn: 'you', yourHand: '♣8', field: '♥8' } };
  }

  const dom = new JSDOM('<main id="panel"></main>', { url: 'http://localhost/' });
  const root = dom.window.document.getElementById('panel')!;
  const abort = new dom.window.AbortController();
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('window', dom.window);

  const rpc = world.webUi().invoke!;
  let refresh: () => void = () => { throw new Error('未注册轮询'); };
  vi.spyOn(dom.window, 'setInterval').mockImplementation((callback) => {
    refresh = callback as () => void;
    return 1;
  });
  const tick = async () => { refresh(); await new Promise<void>((resolve) => setImmediate(resolve)); };
  const friends: Array<{ id: string; nickname: string; online: boolean }> = [];
  const calls = vi.fn(async (method: string, args: unknown[] = []) => {
    if (scenario === '好友列表' && method === 'online') return { status: 'idle', friends };
    return rpc('table', method, args);
  });
  const ctx = {
    pageId: 'world:casino', panelId: 'table', language: 'zh', root, signal: abort.signal,
    invoke: async <T,>(method: string, args?: unknown[]) => await calls(method, args) as T,
    stream: () => ({ open: true, send() {}, dispose() {} }),
  } satisfies Pick<WebUiPanelContext, 'pageId' | 'panelId' | 'language' | 'root' | 'signal' | 'invoke' | 'stream'>;
  await client.panels.table.mount(ctx as unknown as WebUiPanelContext);

  try {
    // 主菜单 → 联机页。
    const modeBtns = [...root.querySelectorAll<HTMLButtonElement>('.mode-grid .game-card button')];
    expect(modeBtns.length).toBe(2);
    modeBtns[1]!.click();
    await wait();

    if (scenario === '好友列表') {
      for (let i = 0; i < 9; i++) await tick();
      expect(root.querySelectorAll('.online-friends .lobby-empty')).toHaveLength(1);
      friends.push({ id: PEER, nickname: '牌友', online: true });
      await tick();
      expect(root.querySelectorAll('.online-friends .lobby-empty')).toHaveLength(0);
      expect(root.querySelectorAll('.friend-row')).toHaveLength(1);
      return;
    }
    // 点左侧状态卡进入观战。
    const title = root.querySelector<HTMLElement>('.online-status-title');
    expect(title).not.toBeNull();
    title!.click();
    await wait(80);
    expect(root.querySelector('.spectate-bar')).not.toBeNull(); // 已进入观战
    expect(root.textContent).toContain('只读');

    expect(root.querySelector('.seatstats, .history, .pickable, .betbuild, .btnrow')).toBeNull();
    expect([...root.querySelectorAll('button')].every(b => b.closest('.casino-topbar, .spectate-bar'))).toBe(true);
    expect(root.querySelector('.table-activity')).toBeNull();
    if (scenario === '德州') {
      Object.assign(session, { activity: [
        { round: 1, self: true, street: 'preflop', action: 'call' },
        { round: 1, self: false, street: 'flop', action: 'bet', amount: 20 },
      ] });
      await tick(); await tick();
      const log = root.querySelector('.table-activity')!;
      expect(log.querySelector('summary')?.textContent).toContain('本场动态');
      expect(log.querySelectorAll('li')).toHaveLength(2);
      expect(log.querySelector('li')?.textContent).toContain('第 1 手 · 翻牌 · 对方 下注 20');
      expect(log.textContent).toContain('我方 AI 跟注');
      expect(log.textContent).not.toMatch(/[♣♦♥♠]/);
    }
    if (scenario.startsWith('21 点')) {
      const bank = scenario === '21 点庄家';
      expect(root.querySelector('.casino-round')?.textContent).toContain(bank ? '本手你是庄家' : '本手对方坐庄');
      expect(root.querySelector('.seat-head')?.textContent).toContain(bank ? '我庄家' : '对方庄家');
      expect(root.querySelector('.delta')?.textContent).toBe(bank ? '-30' : '+30');
      expect(root.querySelector('.banner.wait')).toBeNull();
      const felt = root.querySelector('.felt');
      await tick();
      expect(root.querySelector('.felt')).toBe(felt);
    } else {
      expect(root.querySelector('.spectate-status')?.textContent).toContain('我方 AI');
      if (scenario === '抽鬼牌') {
        expect(root.querySelector('.hidden-reveal')).toBeNull();
        Object.assign(sp.session as object, { lastSettle: { result: 'player', hidden: '♥7' } });
        await tick();
        expect(root.querySelector('.hidden-reveal')?.textContent).toContain('♥7');
        expect(root.querySelector('.banner.win')).not.toBeNull();
        expect(root.querySelector('.spectate-status')).toBeNull();
      }
    }
    root.querySelector<HTMLButtonElement>('.spectate-bar button')!.click();
    await tick();
    expect(root.querySelector('.spectate-bar')).toBeNull();
    expect(root.querySelector('.online-friends')).not.toBeNull();
    expect(calls.mock.calls.filter(([method]) => method === 'action')).toHaveLength(0);
  } finally {
    abort.abort();
    vi.unstubAllGlobals();
    dom.window.close();
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
