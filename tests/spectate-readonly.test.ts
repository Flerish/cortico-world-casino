/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { expect, it, vi } from 'vitest';
import type { WebUiPanelContext } from 'cortico/web/shared/client-panel.ts';
import { CASINO_DEFAULTS } from '../src/config.ts';
import client from '../src/webui/client.ts';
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

/**
 * 观战面板复用的是单机牌桌渲染,按钮照常画出来。若不在动作入口拦住,
 * 点"跟注"会把 action 发给本地牌桌——本地恰好在打同款游戏时等于串台操作。
 */
it('观战是只读视角:牌桌上的跟注按钮不会把动作发给本地牌桌', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casino-spectate-readonly-'));
  const world = new CasinoWorld({
    cfg: {
      ...CASINO_DEFAULTS,
      dealDelayMs: 0,
      proactiveInvite: false,
      starpostEnabled: true,
      starpostBotId: ME,
      starpostToken: 't'.repeat(32),
      starpostPollMs: 0,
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
  (world as unknown as { starpost: { session: unknown } }).starpost.session = session;

  const dom = new JSDOM('<main id="panel"></main>', { url: 'http://localhost/' });
  const root = dom.window.document.getElementById('panel')!;
  const abort = new dom.window.AbortController();
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('window', dom.window);

  const rpc = world.webUi().invoke!;
  const calls = vi.fn((method: string, args: unknown[] = []) => rpc('table', method, args));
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

    // 点左侧状态卡进入观战。
    const title = root.querySelector<HTMLElement>('.online-status-title');
    expect(title).not.toBeNull();
    title!.click();
    await wait(80);
    expect(root.querySelector('.spectate-bar')).not.toBeNull(); // 已进入观战
    expect(root.textContent).toContain('只读');

    const before = calls.mock.calls.filter((c) => c[0] === 'action').length;
    const callBtn = [...root.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => (b.textContent ?? '').includes('跟注'));
    expect(callBtn).toBeDefined();
    callBtn!.click();
    await wait(30);
    const after = calls.mock.calls.filter((c) => c[0] === 'action').length;
    expect(after).toBe(before); // 观战点跟注不发 action
  } finally {
    abort.abort();
    vi.unstubAllGlobals();
    dom.window.close();
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
