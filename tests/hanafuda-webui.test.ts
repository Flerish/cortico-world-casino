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
import { freshHanafudaDeck } from '../src/hanafuda.ts';
import { newHanafudaState, newTable } from '../src/table.ts';
import { loadTable, saveTable } from '../src/table-store.ts';
import client from '../src/webui/client.ts';
import { CasinoWorld } from '../src/world.ts';
import { FakeHost } from './helpers/fake-host.ts';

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
      playerHand: [played, card(6, 2)], aiHand: [card(5, 2)], deck: [hidden, moon],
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
