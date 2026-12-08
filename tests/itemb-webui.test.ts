/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/// <reference path="../src/webui/assets.d.ts" />

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import type { WebUiPanelContext } from 'cortico/web/shared/client-panel.ts';
import { CASINO_DEFAULTS } from '../src/config.ts';
import { ibNewState, type ItemBlackjackState } from '../src/item-blackjack.ts';
import { newTable } from '../src/table.ts';
import { loadTable, saveTable } from '../src/table-store.ts';
import client from '../src/webui/client.ts';
import { CasinoWorld } from '../src/world.ts';
import { FakeHost } from './helpers/fake-host.ts';

const zeroRng = () => 0.42;

let dir: string;

function itembState(): ItemBlackjackState {
  const table = loadTable(dir)!;
  return table.itemBlackjack!;
}

async function mountPanel(): Promise<{ root: HTMLElement; dom: import('jsdom').JSDOM; abort: AbortController; world: CasinoWorld }> {
  const dom = new JSDOM('<main id="panel"></main>', { url: 'http://localhost/' });
  const root = dom.window.document.getElementById('panel')!;
  const abort = new dom.window.AbortController();
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('window', dom.window);
  const world = new CasinoWorld({ cfg: { ...CASINO_DEFAULTS, dealDelayMs: 0, proactiveInvite: false }, dataDir: dir, botDir: dir, timezone: 'UTC' });
  await world.start(new FakeHost());
  const rpc = world.webUi().invoke!;
  const calls = vi.fn((method: string, args: unknown[] = []) => rpc('table', method, args));
  const ctx = {
    pageId: 'world:casino', panelId: 'table', language: 'zh', root, signal: abort.signal,
    invoke: async <T>(method: string, args?: unknown[]) => await calls(method, args) as T,
    stream: () => ({ open: true, send() {}, dispose() {} }),
  };
  await client.panels.table.mount(ctx as unknown as WebUiPanelContext);
  expect(root.querySelector('.casino-error')?.textContent ?? '').toBe('');
  (root as unknown as { calls: typeof calls }).calls = calls;
  return { root, dom, abort, world };
}

it('道具版结算横幅：AI 赢时写「AI 赢下」，不把赢家写成我', async () => {
  dir = mkdtempSync(join(tmpdir(), 'casino-itemb-webui-'));
  try {
    const table = newTable(CASINO_DEFAULTS.startChips);
    table.game = table.seatsOwner = 'itemb';
    const ib = table.itemBlackjack = ibNewState(CASINO_DEFAULTS.startChips, zeroRng);
    Object.assign(ib, {
      phase: 'over' as const,
      revealed: true,
      lastResult: { at: '2026-12-08T00:00:00.000Z', round: 1, banker: 'ai', winner: 'ai' as const, reason: '点数更高', pot: 20, aiTotal: 21, playerTotal: 19, aiCards: ['♠A'], playerCards: ['♥2'], itemLog: [] },
    });
    saveTable(dir, table);
    const { root, dom, abort, world } = await mountPanel();
    try {
      const banner = root.querySelector('.ib-result')!;
      expect(banner).not.toBeNull();
      expect(banner.textContent).toContain('AI赢下 20');
      expect(banner.textContent).not.toContain('我赢下');
    } finally {
      abort.abort();
      vi.unstubAllGlobals();
      dom.window.close();
      await world.stop();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('胶水二选一：按钮列出两张候选牌面，点第几张就提交 index 几', async () => {
  dir = mkdtempSync(join(tmpdir(), 'casino-itemb-webui-'));
  try {
    const table = newTable(CASINO_DEFAULTS.startChips);
    table.game = table.seatsOwner = 'itemb';
    const ib = table.itemBlackjack = ibNewState(CASINO_DEFAULTS.startChips, zeroRng);
    ib.phase = 'glue';
    ib.glueChoice = { ai: [], player: [{ rank: 1, suit: 0 }, { rank: 5, suit: 3 }] };
    ib.gluePicked = { ai: true, player: false };
    saveTable(dir, table);
    const { root, dom, abort, world } = await mountPanel();
    try {
      const buttons = [...root.querySelectorAll<HTMLButtonElement>('.ib-controls button')];
      expect(buttons.map((b) => b.textContent)).toEqual([expect.stringContaining('♠A'), expect.stringContaining('♦5')]);
      buttons[1]!.click();
      const rpc = (root as unknown as { calls: ReturnType<typeof vi.fn> }).calls;
      expect(rpc).toHaveBeenLastCalledWith('action', [{ action: 'ib-glue', index: 1 }]);
      expect(itembState().gluePicked.player).toBe(true);
    } finally {
      abort.abort();
      vi.unstubAllGlobals();
      dom.window.close();
      await world.stop();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('道具阶段点牌定索引：改牌/换牌/看牌都用点选位置，弃道具弃选中的那件', async () => {
  dir = mkdtempSync(join(tmpdir(), 'casino-itemb-webui-'));
  try {
    const table = newTable(CASINO_DEFAULTS.startChips);
    table.game = table.seatsOwner = 'itemb';
    const ib = table.itemBlackjack = ibNewState(CASINO_DEFAULTS.startChips, zeroRng);
    ib.phase = 'item';
    ib.player.items = ['lighter', 'hat', 'scratch'];
    ib.ai.items = [];
    saveTable(dir, table);
    const { root, dom, abort, world } = await mountPanel();
    try {
      const rpc = (root as unknown as { calls: ReturnType<typeof vi.fn> }).calls;
      // 道具按钮显示名称而不是内部 id
      const itemNames = () => [...root.querySelectorAll<HTMLButtonElement>('.ib-controls .ib-offer')].map((b) => b.textContent);
      expect(itemNames()).toEqual(['打火机', '魔术帽', '刮刮乐']);
      // 点自己的第二张牌、对方的第一张牌作为目标位置(每次点牌后控件区重渲染,重新取按钮)
      const myRow = root.querySelectorAll<HTMLElement>('.ib-side:nth-child(2) .ib-card');
      const oppRow = root.querySelectorAll<HTMLElement>('.ib-side:nth-child(1) .ib-card');
      expect(myRow.length).toBe(2);
      myRow[1]!.click();
      oppRow[0]!.click();
      // 弃道具:先选中第三件再弃,应弃 index 2 而不是固定 0
      [...root.querySelectorAll<HTMLButtonElement>('.ib-controls .ib-offer')][2]!.click();
      const discard = [...root.querySelectorAll<HTMLButtonElement>('.ib-controls button')].find((b) => b.textContent!.includes('弃'))!;
      discard.click();
      expect(rpc).toHaveBeenLastCalledWith('action', [{ action: 'ib-discard', index: 2 }]);
      expect(itembState().player.items).toEqual(['lighter', 'hat']);
      await vi.waitFor(() => expect(itemNames()).toEqual(['打火机', '魔术帽']));
      // 选中打火机与魔术帽后使用:改造用自己的第二张,换牌用自己第二张换对方第一张
      const itemButtons = [...root.querySelectorAll<HTMLButtonElement>('.ib-controls .ib-offer')];
      expect(itemButtons.map((b) => b.textContent)).toEqual(['打火机', '魔术帽']);
      itemButtons[0]!.click();
      itemButtons[1]!.click();
      const use = [...root.querySelectorAll<HTMLButtonElement>('.ib-controls button')].find((b) => b.textContent!.includes('使用'))!;
      use.click();
      expect(rpc).toHaveBeenLastCalledWith('action', [{
        action: 'ib-use',
        uses: [
          { item: 'lighter', cardIndex: 1 },
          { item: 'hat', ownIndex: 1, targetIndex: 0 },
        ],
      }]);
    } finally {
      abort.abort();
      vi.unstubAllGlobals();
      dom.window.close();
      await world.stop();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

