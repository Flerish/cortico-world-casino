/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/// <reference path="../src/webui/assets.d.ts" />

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { expect, it, vi } from 'vitest';
import type { WebUiPanelContext } from 'cortico/web/shared/client-panel.ts';
import { CASINO_DEFAULTS } from '../src/config.ts';
import { freshHanafudaDeck, hanafudaPayout } from '../src/hanafuda.ts';
import { newHanafudaState, newTable } from '../src/table.ts';
import { loadTable, saveTable } from '../src/table-store.ts';
import client from '../src/webui/client.ts';
import { CasinoWorld } from '../src/world.ts';
import { FakeHost } from './helpers/fake-host.ts';

it('花札面板:中央役分以「你」为先(与席位牌一致);菊上杯在粕列标兼粕;手牌尽时只给收手', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'casino-hanafuda-webui-'));
  const world = new CasinoWorld({ cfg: { ...CASINO_DEFAULTS, dealDelayMs: 0, proactiveInvite: false }, dataDir: dir, botDir: dir, timezone: 'UTC' });
  const dom = new JSDOM('<main id="panel"></main>', { url: 'http://localhost/' });
  const root = dom.window.document.getElementById('panel')!;
  const abort = new dom.window.AbortController();

  try {
    vi.stubGlobal('document', dom.window.document);
    vi.stubGlobal('window', dom.window);
    const deck = freshHanafudaDeck();
    const card = (rank: number, suit: number) => deck.find((c) => c.rank === rank && c.suit === suit)!;
    const table = newTable(CASINO_DEFAULTS.startChips);
    table.game = table.seatsOwner = 'hanafuda';
    const h = Object.assign(newHanafudaState('player'), {
      round: 1, phase: 'decide' as const,
      // AI 三光 6 分,玩家 9♥ + 9 张纯粕 = 粕役成立 1 分 → 役分 你 1 — 对方 6
      aiCollect: { light: [card(1, 0), card(3, 0), card(8, 0)], tane: [], tan: [], kasu: [] },
      playerCollect: {
        light: [], tane: [card(9, 1)], tan: [],
        kasu: [card(1, 2), card(1, 2), card(2, 2), card(2, 2), card(3, 2), card(3, 2), card(4, 2), card(4, 2), card(5, 2)],
      },
      playerHand: [],
      aiHand: [card(6, 2)],
      field: [card(7, 2)],
      deck: [card(11, 2)],
    });
    h.aiScore = 6;
    h.playerScore = 1;
    table.hanafuda = h;
    saveTable(dir, table);
    await world.start(new FakeHost());

    const rpc = world.webUi().invoke!;
    const ctx = {
      pageId: 'world:casino', panelId: 'table', language: 'zh', root, signal: abort.signal,
      invoke: async <T>(method: string, args?: unknown[]) => await rpc('table', method, args ?? []) as T,
      stream: () => ({ open: true, send() {}, dispose() {} }),
    } satisfies Pick<WebUiPanelContext, 'pageId' | 'panelId' | 'language' | 'root' | 'signal' | 'invoke' | 'stream'>;
    await client.panels.table.mount(ctx as unknown as WebUiPanelContext);

    // 中央横幅:玩家自己的分必须挂在「你」上(修复前把 AI 的分显示成你的)
    const potText = root.querySelector('.hanafuda .pot-num')?.textContent ?? '';
    expect(potText).toContain('你 1');
    expect(potText).toContain('对方 6');

    // 粕列把菊上杯按兼粕补一条,张数与役分口径一致(9 张纯粕 + 9♥ = 粕 10 张)
    const cols = [...root.querySelectorAll('.hanafuda > .seat:last-child .hf-col')];
    const kasuChips = [...cols[3]!.querySelectorAll('.hf-chip')].map((c) => c.textContent ?? '');
    expect(kasuChips).toContain('菊上杯(兼粕)');
    expect(kasuChips.length).toBe(10);

    // 手牌已尽:こいこい 按钮不出现,只留收手 + 说明
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('.btnrow button')];
    expect(buttons.length).toBe(1);
    expect(buttons[0]!.textContent).toContain('收手');
    expect(root.textContent).toContain('你的手牌已打完');
    expect(root.querySelector('.hf-preview')?.textContent).toContain('现在收手 +1');
    expect(root.querySelector('.hf-progress summary')?.textContent).toContain('粕 +1');
    expect(root.querySelector('.hf-progress-list')?.textContent).toContain('对方已收 樱上幕');
  } finally {
    abort.abort();
    vi.unstubAllGlobals();
    dom.window.close();
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('收手预览和结算共用原始役分，七文与对手喊继续独立翻倍', () => {
  expect(hanafudaPayout(6, true, true).total).toBe(12);
  expect(hanafudaPayout(7, false, true).total).toBe(14);
  expect(hanafudaPayout(7, true, false).total).toBe(14);
  expect(hanafudaPayout(7, true, true).total).toBe(28);
});

it.each([
  { index: 0, suit: 1, name: '芒上雁', collected: 'tane' },
  { index: 1, suit: 2, name: '芒粕', collected: 'kasu' },
])('花札面板点 $name：只发候选索引 $index，前面的同编号鹿留在场上', async ({ index, suit, name, collected }) => {
  const dir = mkdtempSync(join(tmpdir(), 'casino-hanafuda-webui-'));
  const world = new CasinoWorld({ cfg: { ...CASINO_DEFAULTS, dealDelayMs: 0, proactiveInvite: false }, dataDir: dir, botDir: dir, timezone: 'UTC' });
  const dom = new JSDOM('<main id="panel"></main>', { url: 'http://localhost/' });
  const root = dom.window.document.getElementById('panel')!;
  const abort = new dom.window.AbortController();

  try {
    // 仅给面板提供 DOM；保留 Node 的 URL / fetch 等服务端对象。
    vi.stubGlobal('document', dom.window.document);
    vi.stubGlobal('window', dom.window);
    // 用生产牌组的实际 id；两张候选都排在场牌下标 >= 2，不能碰巧等于候选下标。
    const deck = freshHanafudaDeck();
    const card = (rank: number, suit: number) => deck.find((c) => c.rank === rank && c.suit === suit)!;
    const deer = card(10, 1), wisteria = card(4, 2), goose = card(8, 1), chaff = card(8, 2), moon = card(8, 0);
    const played = card(1, 2), hidden = card(2, 2);
    expect(deer.id).toBe(goose.id);
    const table = newTable(CASINO_DEFAULTS.startChips);
    table.game = table.seatsOwner = 'hanafuda';
    table.hanafuda = Object.assign(newHanafudaState('player'), {
      round: 1, phase: 'playHand' as const, field: [deer, wisteria, goose, chaff],
      playerHand: [played, deck.find(c => c.rank === 8 && c.suit === 2 && c.id !== chaff.id)!], aiHand: [card(5, 2)], deck: [hidden, moon],
    });
    saveTable(dir, table);
    await world.start(new FakeHost());

    // 只替换宿主传输：挂载正式面板，点击 DOM，RPC 转给真实的 world handler。
    const rpc = world.webUi().invoke!;
    const calls = vi.fn((method: string, args: unknown[] = []) => rpc('table', method, args));
    const ctx = {
      pageId: 'world:casino', panelId: 'table', language: 'zh', root, signal: abort.signal,
      invoke: async <T>(method: string, args?: unknown[]) => await calls(method, args) as T,
      stream: () => ({ open: true, send() {}, dispose() {} }),
    } satisfies Pick<WebUiPanelContext, 'pageId' | 'panelId' | 'language' | 'root' | 'signal' | 'invoke' | 'stream'>;
    await client.panels.table.mount(ctx as unknown as WebUiPanelContext);
    expect(root.querySelector('.casino-error')?.textContent ?? '').toBe('');
    const pickedCards = () => [...root.querySelectorAll<HTMLElement>('.hf-field .hcard.hf-pick.pickable')];
    const labels = (cards: HTMLElement[]) => cards.map((c) => c.getAttribute('data-tip'));
    const fieldCards = () => [...root.querySelectorAll<HTMLElement>('.hf-field .hcard')];
    const currentHand = () => loadTable(dir)!.hanafuda!;

    // 不直接调用 Play/Pick；两步都从玩家能点击的实际牌面开始。
    expect(pickedCards()).toEqual([]);
    const sameMonth = root.querySelector<HTMLElement>('.seat:last-child .hcard.pickable[data-tip^="芒粕"]')!;
    sameMonth.dispatchEvent(new dom.window.MouseEvent('mouseenter'));
    expect(root.querySelectorAll('.hf-field .hf-match')).toHaveLength(2);
    sameMonth.dispatchEvent(new dom.window.MouseEvent('mouseleave'));
    expect(root.querySelector('.hf-field .hf-match')).toBeNull();
    expect(calls.mock.calls.some(([method]) => method === 'action')).toBe(false);
    root.querySelector<HTMLElement>('.hanafuda > .seat:last-child .hcard.pickable[data-tip^="松粕"]')!.click();
    expect(calls).toHaveBeenLastCalledWith('action', [{ action: 'hanafudaPlay', index: 0 }]);
    await vi.waitFor(() => expect(labels(pickedCards())).toEqual([expect.stringContaining('芒上雁'), expect.stringContaining('芒粕')]));
    expect(root.querySelectorAll('.hf-field .hcard.hf-pick')).toHaveLength(2);
    expect(root.querySelectorAll('.hf-field .hcard.pickable')).toHaveLength(2);
    expect(root.textContent).toContain('翻出的山札');
    expect(root.querySelector('.hanafuda .pot-inner .hcard[data-tip^="芒上月"] svg')).not.toBeNull();
    expect(root.querySelector('[data-tip^="梅粕"]')).toBeNull();

    const before = currentHand();
    const callsBefore = calls.mock.calls.length;
    fieldCards().filter((c) => !c.classList.contains('hf-pick')).forEach((c) => c.click());
    expect(calls).toHaveBeenCalledTimes(callsBefore);
    expect(currentHand()).toEqual(before);

    pickedCards()[index]!.querySelector('svg')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    expect(calls).toHaveBeenCalledTimes(callsBefore + 1);
    expect(calls).toHaveBeenLastCalledWith('action', [{ action: 'hanafudaPick', index, cardKey: `8:${suit}:0` }]);
    await vi.waitFor(() => expect(root.querySelectorAll('.hf-field .hf-pick')).toHaveLength(0));
    const selected = index === 0 ? goose : chaff;
    const other = index === 0 ? chaff : goose;
    expect(currentHand()).toMatchObject({
      pickOwner: null, field: [deer, wisteria, other, played], deck: [hidden],
      playerCollect: { light: [moon], tane: [], tan: [], kasu: [], [collected]: [selected] },
    });
    expect(labels(fieldCards())).toContainEqual(expect.stringContaining('红叶鹿'));
    expect(labels(fieldCards())).not.toContainEqual(expect.stringContaining(name));
    const chips = [...root.querySelectorAll('.hanafuda > .seat:last-child .hf-chip')].map((c) => c.textContent);
    expect(chips).toEqual([expect.stringContaining('芒上月'), expect.stringContaining(name)]);
    expect(root.querySelector('.hanafuda .pot-inner .hcard[data-tip^="芒上月"] svg')).not.toBeNull();
    expect(root.querySelector('.casino-error')?.textContent ?? '').toBe('');
  } finally {
    abort.abort();
    vi.unstubAllGlobals();
    dom.window.close();
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
