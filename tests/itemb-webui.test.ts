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
import { panelText } from '../src/webui/strings.ts';
import { buildRules } from '../src/webui/rules.ts';
import { newTable } from '../src/table.ts';
import { loadTable, saveTable } from '../src/table-store.ts';
import { loadMatches } from '../src/matches.ts';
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

it('道具版规则入口只显示专属玩法与十件道具说明', () => {
  const dom = new JSDOM('<main></main>');
  const abort = new dom.window.AbortController();
  vi.stubGlobal('document', dom.window.document);
  try {
    const rules = buildRules({ signal: abort.signal } as unknown as WebUiPanelContext, panelText('zh'), 'itemb', () => {});
    const text = rules.textContent ?? '';
    expect(text).toContain('玩法流程');
    expect(text).toContain('迷雾');
    expect(text).toContain('黄金筹码');
    expect(text).not.toContain('怎么抽牌');
    expect(text).not.toContain('单挑行动顺序');
  } finally {
    abort.abort();
    vi.unstubAllGlobals();
    dom.window.close();
  }
});

it('道具版桌面清楚标识阶段、分区手牌与规则入口', async () => {
  dir = mkdtempSync(join(tmpdir(), 'casino-itemb-webui-'));
  try {
    const table = newTable(CASINO_DEFAULTS.startChips);
    table.game = table.seatsOwner = 'itemb';
    const ib = table.itemBlackjack = ibNewState(CASINO_DEFAULTS.startChips, zeroRng);
    ib.phase = 'decide';
    saveTable(dir, table);
    const { root, dom, abort, world } = await mountPanel();
    try {
      expect(root.querySelector('.ib-phase')?.textContent).toContain('选择抽牌');
      expect(root.querySelector('.ib-table')).not.toBeNull();
      expect(root.querySelectorAll('.ib-side')).toHaveLength(2);
      expect(root.querySelector('.ib-wallet')).not.toBeNull();
      expect(root.querySelector('.ib-controls-panel')).not.toBeNull();
      expect([...root.querySelectorAll('.ib-head button')].some((button) => button.textContent === '规则说明')).toBe(true);
      root.querySelector<HTMLButtonElement>('.ib-head button')!.click();
      expect(root.querySelector('.rules-overlay')?.textContent).toContain('道具效果');
      expect(root.querySelector('.rules-overlay')?.textContent).not.toContain('怎么抽牌');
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

it('道具版明暗牌标签和商店选择、清空、确认/取消闭环正确', async () => {
  dir = mkdtempSync(join(tmpdir(), 'casino-itemb-webui-'));
  try {
    const table = newTable(CASINO_DEFAULTS.startChips);
    table.game = table.seatsOwner = 'itemb';
    const ib = table.itemBlackjack = ibNewState(CASINO_DEFAULTS.startChips, zeroRng);
    ib.phase = 'shop';
    ib.offers = [{ item: 'fog', price: 20 }, { item: 'lighter', price: 40 }];
    ib.shopDone = { ai: false, player: false };
    saveTable(dir, table);
    const { root, dom, abort, world } = await mountPanel();
    try {
      const rpc = (root as unknown as { calls: ReturnType<typeof vi.fn> }).calls;
      const cards = [...root.querySelectorAll<HTMLElement>('.ib-card')];
      expect(cards.map((c) => c.querySelector('.ib-card-state')?.textContent)).toEqual(['明牌', '暗牌', '明牌', '明牌']);
      expect(root.querySelector('.ib-shop-capacity')?.textContent).toContain('可再买');
      const offer = [...root.querySelectorAll<HTMLButtonElement>('.ib-shop-card')][0]!;
      offer.click();
      expect(root.querySelector('.ib-shop-summary')?.textContent).toContain('已选 1 件 · 共 20 筹码');
      [...root.querySelectorAll<HTMLButtonElement>('.ib-controls button')].find((b) => b.textContent === '清空选择')!.click();
      expect(root.querySelector('.ib-shop-summary')?.textContent).toContain('已选 0 件');
      [...root.querySelectorAll<HTMLButtonElement>('.ib-shop-card')][0]!.click();
      const buy = [...root.querySelectorAll<HTMLButtonElement>('.ib-controls button')].find((b) => b.textContent === '确认购买')!;
      buy.click();
      expect(root.querySelector('[role="dialog"]')?.textContent).toContain('确认购买 1 件道具，共花费 20 筹码？');
      expect(rpc).not.toHaveBeenCalledWith('action', expect.anything());
      root.querySelector<HTMLButtonElement>('.ib-confirm-actions button')!.click();
      expect(root.querySelector('[role="dialog"]')).toBeNull();
      expect(rpc).not.toHaveBeenCalledWith('action', [{ action: 'ib-shop', ids: ['fog'] }]);
      buy.click();
      root.querySelector<HTMLButtonElement>('.ib-confirm-actions button.primary')!.click();
      expect(rpc).toHaveBeenLastCalledWith('action', [{ action: 'ib-shop', ids: ['fog'] }]);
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

it('道具版不可逆决策确认可由 Escape 取消且不发送动作', async () => {
  dir = mkdtempSync(join(tmpdir(), 'casino-itemb-webui-'));
  try {
    const table = newTable(CASINO_DEFAULTS.startChips);
    table.game = table.seatsOwner = 'itemb';
    const ib = table.itemBlackjack = ibNewState(CASINO_DEFAULTS.startChips, zeroRng);
    ib.phase = 'decide';
    saveTable(dir, table);
    const { root, dom, abort, world } = await mountPanel();
    try {
      const rpc = (root as unknown as { calls: ReturnType<typeof vi.fn> }).calls;
      [...root.querySelectorAll<HTMLButtonElement>('.ib-controls button')].find((b) => b.textContent === '放弃')!.click();
      expect(root.querySelector('[role="dialog"]')).not.toBeNull();
      root.querySelector<HTMLElement>('.ib-confirm-overlay')!.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(root.querySelector('[role="dialog"]')).toBeNull();
      expect(rpc).not.toHaveBeenCalledWith('action', [{ action: 'ib-decide', choice: 'fold' }]);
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

it('道具阶段无道具时显示提示；跳过确认后提交空 uses 且保留库存', async () => {
  dir = mkdtempSync(join(tmpdir(), 'casino-itemb-webui-'));
  try {
    const table = newTable(CASINO_DEFAULTS.startChips);
    table.game = table.seatsOwner = 'itemb';
    const ib = table.itemBlackjack = ibNewState(CASINO_DEFAULTS.startChips, zeroRng);
    ib.phase = 'item';
    ib.player.cards = [{ rank: 7, suit: 0 }, { rank: 3, suit: 2 }];
    ib.ai.cards = [{ rank: 9, suit: 1 }, { rank: 2, suit: 0, hidden: true }];
    ib.player.items = [];
    ib.ai.items = [];
    ib.player.commitDecision = 'stand';
    ib.ai.commitDecision = 'stand';
    // 模拟 AI 已密封提交空列表，轮到玩家提交本周期道具。
    ib.ai.commitItems = [];
    saveTable(dir, table);
    const { root, dom, abort, world } = await mountPanel();
    try {
      const rpc = (root as unknown as { calls: ReturnType<typeof vi.fn> }).calls;
      expect(root.querySelector('.ib-controls-hint')?.textContent).toContain('没有道具');
      const skip = [...root.querySelectorAll<HTMLButtonElement>('.ib-controls button')].find((button) => button.textContent === '不用道具')!;
      skip.click();
      expect(root.querySelector('[role="dialog"]')?.textContent).toContain('未使用道具会保留');
      expect(rpc).not.toHaveBeenCalledWith('action', expect.anything());
      root.querySelector<HTMLButtonElement>('.ib-confirm-actions button.primary')!.click();
      await vi.waitFor(() => expect(rpc.mock.calls.some(([method, args]) => method === 'action' && args?.[0] && (args[0] as { action?: string }).action === 'ib-use')).toBe(true));
      const useCall = rpc.mock.calls.find(([method, args]) => method === 'action' && args?.[0] && (args[0] as { action?: string }).action === 'ib-use');
      expect(useCall).toEqual(['action', [{ action: 'ib-use', uses: [] }]]);
      expect(itembState().player.items).toEqual([]);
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
      // 道具按钮显示名称和简短效果说明，而不是内部 id
      const itemNames = () => [...root.querySelectorAll<HTMLButtonElement>('.ib-controls .ib-offer')].map((b) => b.querySelector('.ib-offer-name')?.textContent);
      expect(itemNames()).toEqual(['打火机', '魔术帽', '刮刮乐']);
      expect(root.querySelector('.ib-controls .ib-offer .ib-offer-effect')?.textContent).toContain('自身牌点数 +1');
      expect(root.querySelector<HTMLButtonElement>('.ib-controls button:not(.ib-offer)')?.textContent).toBe('使用道具(最多2件)');
      expect(root.querySelector<HTMLDivElement>('.ib-preview')?.hidden).toBe(true);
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
      expect(itemButtons.map((b) => b.querySelector('.ib-offer-name')?.textContent)).toEqual(['打火机', '魔术帽']);
      itemButtons[0]!.click();
      expect(root.querySelector<HTMLDivElement>('.ib-preview')?.hidden).toBe(false);
      expect(root.querySelector('.ib-preview')?.textContent).toContain('打火机');
      expect(root.querySelector('.ib-preview')?.textContent).toContain('8 → 9');
      itemButtons[1]!.click();
      const use = [...root.querySelectorAll<HTMLButtonElement>('.ib-controls button')].find((b) => b.textContent!.includes('使用'))!;
      use.click();
      root.querySelector<HTMLButtonElement>('.ib-confirm-actions button.primary')!.click();
      await vi.waitFor(() => {
        expect(rpc).toHaveBeenLastCalledWith('action', [{
          action: 'ib-use',
          uses: [
            { item: 'lighter', cardIndex: 1 },
            { item: 'hat', ownIndex: 1, targetIndex: 0 },
          ],
        }]);
        expect(root.querySelector('.ib-confirm-overlay')).toBeNull();
      });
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


it('己方手牌含软 A 时显示引擎合计，不逐张硬加', async () => {
  dir = mkdtempSync(join(tmpdir(), 'casino-itemb-webui-'));
  try {
    const table = newTable(CASINO_DEFAULTS.startChips);
    table.game = table.seatsOwner = 'itemb';
    const ib = table.itemBlackjack = ibNewState(CASINO_DEFAULTS.startChips, zeroRng);
    ib.phase = 'decide';
    ib.player.cards = [{ rank: 1, suit: 0 }, { rank: 6, suit: 1, hidden: true }];
    ib.ai.cards = [{ rank: 10, suit: 0 }, { rank: 2, suit: 0, hidden: true }];
    saveTable(dir, table);
    const { root, dom, abort, world } = await mountPanel();
    try {
      expect(root.querySelector('.ib-side:nth-child(2) .ib-total')?.textContent).toBe('17');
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

it('先选道具再点目标牌，已选道具与预览不会因重渲染丢失', async () => {
  dir = mkdtempSync(join(tmpdir(), 'casino-itemb-webui-'));
  try {
    const table = newTable(CASINO_DEFAULTS.startChips);
    table.game = table.seatsOwner = 'itemb';
    const ib = table.itemBlackjack = ibNewState(CASINO_DEFAULTS.startChips, zeroRng);
    ib.phase = 'item';
    ib.player.cards = [{ rank: 5, suit: 0 }, { rank: 8, suit: 1 }];
    ib.ai.cards = [{ rank: 9, suit: 0 }, { rank: 2, suit: 1, hidden: true }];
    ib.player.items = ['lighter'];
    ib.ai.items = [];
    saveTable(dir, table);
    const { root, dom, abort, world } = await mountPanel();
    try {
      const offers = () => [...root.querySelectorAll<HTMLButtonElement>('.ib-controls .ib-offer')];
      const myCards = () => [...root.querySelectorAll<HTMLElement>('.ib-side:nth-child(2) .ib-card')];
      offers()[0]!.click();
      expect(root.querySelector('.ib-preview')?.textContent).toContain('5 → 6');
      // 点自己的第二张牌(8)触发整页重渲染,选中仍保留并更新预览。
      myCards()[1]!.click();
      expect(offers()[0]!.classList.contains('sel')).toBe(true);
      const use = [...root.querySelectorAll<HTMLButtonElement>('.ib-controls button')].find((b) => b.textContent!.includes('使用'))!;
      expect(use.disabled).toBe(false);
      expect(root.querySelector('.ib-preview')?.textContent).toContain('8 → 9');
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

it('改造预览沿用引擎边界：打火机对 10 无效，威士忌对 K 无效、对 10 有效', async () => {
  dir = mkdtempSync(join(tmpdir(), 'casino-itemb-webui-'));
  try {
    const table = newTable(CASINO_DEFAULTS.startChips);
    table.game = table.seatsOwner = 'itemb';
    const ib = table.itemBlackjack = ibNewState(CASINO_DEFAULTS.startChips, zeroRng);
    ib.phase = 'item';
    ib.player.items = ['lighter', 'whiskey'];
    ib.ai.items = [];
    ib.player.cards = [{ rank: 10, suit: 0 }, { rank: 13, suit: 3 }];
    ib.ai.cards = [{ rank: 9, suit: 0 }, { rank: 2, suit: 1, hidden: true }];
    saveTable(dir, table);
    const { root, dom, abort, world } = await mountPanel();
    try {
      const offers = () => [...root.querySelectorAll<HTMLButtonElement>('.ib-controls .ib-offer')];
      const myCards = () => [...root.querySelectorAll<HTMLElement>('.ib-side:nth-child(2) .ib-card')];
      const preview = () => root.querySelector<HTMLDivElement>('.ib-preview')!;
      offers()[0]!.click(); // 打火机
      myCards()[0]!.click(); // 10
      expect(preview().classList.contains('warning')).toBe(true);
      expect(preview().textContent).toContain('不能改造');
      myCards()[1]!.click(); // K
      expect(preview().classList.contains('warning')).toBe(true);
      offers()[0]!.click(); // 取消打火机
      offers()[1]!.click(); // 威士忌
      myCards()[1]!.click(); // K 仍无效
      expect(preview().classList.contains('warning')).toBe(true);
      myCards()[0]!.click(); // 10 可减成 9
      expect(preview().classList.contains('warning')).toBe(false);
      expect(preview().textContent).toContain('10 → 9');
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

it('上一局结算横幅不会串到新一局', async () => {
  dir = mkdtempSync(join(tmpdir(), 'casino-itemb-webui-'));
  try {
    const table = newTable(CASINO_DEFAULTS.startChips);
    table.game = table.seatsOwner = 'itemb';
    const ib = table.itemBlackjack = ibNewState(CASINO_DEFAULTS.startChips, zeroRng);
    ib.round = 2;
    ib.phase = 'item';
    ib.player.items = [];
    ib.ai.items = [];
    ib.lastResult = { at: '2026-12-15T00:00:00.000Z', round: 1, banker: 'ai', winner: 'ai', reason: '点数更高', pot: 20, aiTotal: 21, playerTotal: 19, aiCards: ['♠A'], playerCards: ['♥2'], itemLog: [] };
    saveTable(dir, table);
    const { root, dom, abort, world } = await mountPanel();
    try {
      expect(root.querySelector('.ib-result')).toBeNull();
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

it('满手 3 件道具时商店提供弃牌入口，弃后可以继续购买', async () => {
  dir = mkdtempSync(join(tmpdir(), 'casino-itemb-webui-'));
  try {
    const table = newTable(CASINO_DEFAULTS.startChips);
    table.game = table.seatsOwner = 'itemb';
    const ib = table.itemBlackjack = ibNewState(CASINO_DEFAULTS.startChips, zeroRng);
    ib.phase = 'shop';
    ib.shopDone = { ai: false, player: false };
    ib.offers = [{ item: 'fog', price: 20 }, { item: 'candle', price: 20 }];
    ib.player.items = ['lighter', 'hat', 'scratch'];
    ib.ai.items = [];
    saveTable(dir, table);
    const { root, dom, abort, world } = await mountPanel();
    try {
      const rpc = (root as unknown as { calls: ReturnType<typeof vi.fn> }).calls;
      expect(root.querySelector('.ib-shop-discard')?.textContent).toContain('道具已满 3 件');
      const discardButtons = [...root.querySelectorAll<HTMLButtonElement>('.ib-shop-discard button')];
      expect(discardButtons.map((b) => b.textContent)).toEqual(['弃掉 打火机', '弃掉 魔术帽', '弃掉 刮刮乐']);
      discardButtons[1]!.click();
      expect(root.querySelector('[role="dialog"]')?.textContent).toContain('确认弃掉「魔术帽」？');
      root.querySelector<HTMLButtonElement>('.ib-confirm-actions button.primary')!.click();
      await vi.waitFor(() => expect(itembState().player.items).toEqual(['lighter', 'scratch']));
      expect(rpc.mock.calls.some(([method, args]) => method === 'action' && args?.[0]?.action === 'ib-discard' && args?.[0]?.index === 1)).toBe(true);
      await vi.waitFor(() => expect(root.querySelector('.ib-shop-discard')).toBeNull());
      root.querySelector<HTMLButtonElement>('.ib-shop-card')!.click();
      expect(root.querySelector('.ib-shop-summary')?.textContent).toContain('已选 1 件 · 共 20 筹码');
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

it('整场结束点「再来一场」发送 againItemb、归档旧场次并重开', async () => {
  dir = mkdtempSync(join(tmpdir(), 'casino-itemb-webui-'));
  try {
    const table = newTable(CASINO_DEFAULTS.startChips);
    table.game = table.seatsOwner = 'itemb';
    const ib = table.itemBlackjack = ibNewState(CASINO_DEFAULTS.startChips, zeroRng);
    ib.round = 3;
    ib.phase = 'matchOver';
    ib.ai.chips = 0;
    ib.player.chips = 120;
    ib.revealed = true;
    ib.lastResult = { at: '2026-12-15T00:00:00.000Z', round: 3, banker: 'ai', winner: 'player', reason: '对方爆牌', pot: 60, aiTotal: 22, playerTotal: 18, aiCards: [], playerCards: [], itemLog: [] };
    saveTable(dir, table);
    const { root, dom, abort, world } = await mountPanel();
    try {
      const rpc = (root as unknown as { calls: ReturnType<typeof vi.fn> }).calls;
      const again = [...root.querySelectorAll<HTMLButtonElement>('.ib-controls button')].find((b) => b.textContent === '再来一场')!;
      expect(again).toBeDefined();
      again.click();
      await vi.waitFor(() => expect(itembState().round).toBe(1));
      expect(itembState().phase).toBe('decide');
      expect(rpc.mock.calls.some(([method, args]) => method === 'action' && args?.[0]?.action === 'againItemb')).toBe(true);
      expect(loadMatches(dir)).toHaveLength(1);
      expect(loadMatches(dir)[0]!.rounds).toBe(3);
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

it('整场结束后离开大厅会归档当前场次', async () => {
  dir = mkdtempSync(join(tmpdir(), 'casino-itemb-webui-'));
  try {
    const table = newTable(CASINO_DEFAULTS.startChips);
    table.game = table.seatsOwner = 'itemb';
    const ib = table.itemBlackjack = ibNewState(CASINO_DEFAULTS.startChips, zeroRng);
    ib.round = 2;
    ib.phase = 'matchOver';
    ib.ai.chips = 0;
    ib.player.chips = 90;
    ib.lastResult = { at: '2026-12-15T00:00:00.000Z', round: 2, banker: 'player', winner: 'ai', reason: '对方不跟注', pot: 40, aiTotal: 18, playerTotal: 16, aiCards: [], playerCards: [], itemLog: [] };
    saveTable(dir, table);
    const { root, dom, abort, world } = await mountPanel();
    try {
      const rpc = (root as unknown as { calls: ReturnType<typeof vi.fn> }).calls;
      const snap = await rpc('action', [{ action: 'leave' }]) as { game: string | null };
      expect(snap.game).toBeNull();
      expect(loadMatches(dir)).toHaveLength(1);
      expect(loadMatches(dir)[0]!.rounds).toBe(2);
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
