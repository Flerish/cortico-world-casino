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
import { newHoldemState, newTable } from '../src/table.ts';
import { saveTable } from '../src/table-store.ts';
import client from '../src/webui/client.ts';
import { CasinoWorld } from '../src/world.ts';
import { FakeHost } from './helpers/fake-host.ts';

const card = (rank: number, suit: number) => ({ rank, suit });

/** 挂载正式面板：RPC 走真实 world handler，点击走真实 DOM。 */
async function mountHoldem(tablePatch: Record<string, unknown> | null) {
  const dir = mkdtempSync(join(tmpdir(), 'casino-holdem-webui-'));
  const world = new CasinoWorld({ cfg: { ...CASINO_DEFAULTS, dealDelayMs: 0, proactiveInvite: false }, dataDir: dir, botDir: dir, timezone: 'UTC' });
  const dom = new JSDOM('<main id="panel"></main>', { url: 'http://localhost/' });
  const root = dom.window.document.getElementById('panel')!;
  const abort = new dom.window.AbortController();
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('window', dom.window);

  const table = newTable(CASINO_DEFAULTS.startChips);
  if (tablePatch) {
    table.game = table.seatsOwner = 'holdem';
    table.holdem = Object.assign(newHoldemState('player'), tablePatch) as typeof table.holdem;
  }
  saveTable(dir, table);
  await world.start(new FakeHost());

  const rpc = world.webUi().invoke!;
  const calls = vi.fn((method: string, args: unknown[] = []) => rpc('table', method, args));
  const ctx = {
    pageId: 'world:casino', panelId: 'table', language: 'zh', root, signal: abort.signal,
    invoke: async <T>(method: string, args?: unknown[]) => await calls(method, args) as T,
    stream: () => ({ open: true, send() {}, dispose() {} }),
  } satisfies Pick<WebUiPanelContext, 'pageId' | 'panelId' | 'language' | 'root' | 'signal' | 'invoke' | 'stream'>;
  await client.panels.table.mount(ctx as unknown as WebUiPanelContext);

  const buttons = () => [...root.querySelectorAll<HTMLButtonElement>('button')];
  const byText = (needle: string) => buttons().find((b) => (b.textContent ?? '').includes(needle));
  return {
    root, calls, buttons, byText,
    async close() {
      abort.abort();
      vi.unstubAllGlobals();
      dom.window.close();
      await world.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

it('德州面板：非法金额失焦后仍禁止提交，改正才发送原值', async () => {
  const ui = await mountHoldem({
    phase: 'preflop', round: 1, toAct: 'player', currentBet: 10, minRaise: 10,
    ai: { cards: [card(4, 3), card(1, 1)], committed: 10, street: 10, acted: false, folded: false, allIn: false },
    player: { cards: [card(12, 0), card(7, 1)], committed: 5, street: 5, acted: false, folded: false, allIn: false },
  });
  try {
    const input = ui.root.querySelector<HTMLInputElement>('.betinput')!;
    const go = ui.byText('加注到')!;
    for (const raw of ['20.9', '2e1', '-20', '201', '19', '', '9007199254740993']) {
      input.focus();
      input.value = raw;
      input.dispatchEvent(new window.Event('input'));
      input.blur();
      expect(input.value).toBe(raw);
      expect(go.disabled).toBe(true);
      go.click();
    }
    expect(ui.calls.mock.calls.some(([name]) => name === 'action')).toBe(false);
    input.value = '200';
    input.dispatchEvent(new window.Event('input'));
    go.click();
    expect(ui.calls).toHaveBeenLastCalledWith('action', [{ action: 'raise', amount: 200 }]);
  } finally { await ui.close(); }
});

it.each([true, false])('德州面板：跟不齐时显示实际支付额，对手全押=%s', async allIn => {
  const ui = await mountHoldem({
    phase: 'turn', round: 1, toAct: 'player', currentBet: 50, minRaise: 50,
    ai: { cards: [card(4, 3), card(1, 1)], committed: 50, street: 50, acted: true, folded: false, allIn },
    player: { cards: [card(12, 0), card(7, 1)], committed: 970, street: 0, acted: false, folded: false, allIn: false },
  });
  try {
    expect(ui.byText('跟注 30')?.textContent).toContain('全押');
    expect(ui.byText('过牌')?.disabled).toBe(true);
    expect(ui.root.querySelector('.betbuild')).toBeNull();
    expect(ui.root.textContent).toContain(allIn ? '对方已全押' : '筹码不足以加注');
  } finally { await ui.close(); }
});

it('半池和满池按跟注后底池预填本街目标，确认后才提交', async () => {
  const ui = await mountHoldem({
    phase: 'flop', round: 1, toAct: 'player', currentBet: 20, minRaise: 20,
    community: [card(7, 3), card(2, 3), card(4, 0)],
    ai: { cards: [card(4, 3), card(1, 1)], committed: 40, street: 20, acted: true, folded: false, allIn: false },
    player: { cards: [card(12, 0), card(7, 1)], committed: 20, street: 0, acted: false, folded: false, allIn: false },
  });
  try {
    const input = ui.root.querySelector<HTMLInputElement>('.betinput')!;
    ui.byText('半池')!.click();
    expect(input.value).toBe('60');
    ui.byText('满池')!.click();
    expect(input.value).toBe('100');
    expect(ui.calls.mock.calls.some(([name]) => name === 'action')).toBe(false);
    ui.byText('加注到 100')!.click();
    expect(ui.calls).toHaveBeenLastCalledWith('action', [{ action: 'raise', amount: 100 }]);
  } finally { await ui.close(); }
});

it.each([true, false])('最佳五张仅实际摊牌显示，弃牌=%s', async byFold => {
  const ui = await mountHoldem({
    phase: 'idle', round: 1, winner: 'player', toAct: null, revealHole: !byFold, byFold,
    community: [card(1,0), card(2,0), card(3,0), card(4,0), card(9,1)],
    player: { cards: [card(5,0),card(8,2)], committed: 0, street: 0, acted: true, folded: false, allIn: false },
    ai: { cards: [card(13,1),card(13,2)], committed: 0, street: 0, acted: true, folded: byFold, allIn: false },
  });
  try {
    expect(ui.root.querySelectorAll('.cards .best-self')).toHaveLength(byFold ? 0 : 5);
    expect(ui.root.querySelectorAll('.cards .best-peer')).toHaveLength(byFold ? 0 : 5);
    if (byFold) expect(ui.root.querySelector('.he-best')).toBeNull();
    else {
      expect(ui.root.querySelector('.he-best .best-self')?.textContent).toContain('同花顺(5 高)');
      expect(ui.root.querySelector('.he-best .best-peer')?.textContent).toContain('一对 K');
    }
  } finally { await ui.close(); }
});

it('德州面板：AI 在新一街下注后必须给出跟注，过牌置灰，底池标出未跟注部分', async () => {
  // 复现反馈现场：翻牌双方各投 210，转牌人类过牌后 AI 下注 140。
  const ui = await mountHoldem({
    phase: 'turn', round: 28, button: 'ai', toAct: 'player',
    currentBet: 140, minRaise: 140,
    community: [card(7, 3), card(2, 3), card(4, 0), card(11, 1)],
    ai: { cards: [card(4, 3), card(1, 1)], committed: 350, street: 140, acted: true, folded: false, allIn: false },
    player: { cards: [card(12, 0), card(7, 1)], committed: 210, street: 0, acted: true, folded: false, allIn: false },
  });
  try {
    expect(ui.root.querySelector('.casino-error')?.textContent ?? '').toBe('');
    // 要跟按本街投入算：140，而不是拿累计投入 210 算出 0。
    const call = ui.byText('跟注 140');
    expect(call).toBeDefined();
    expect(call!.disabled).toBe(false);
    const check = ui.byText('过牌');
    expect(check).toBeDefined();
    expect(check!.disabled).toBe(true);
    // 底池仍按已成交显示，并标出未跟注的 140。
    expect(ui.root.querySelector('.pot-num')?.textContent).toBe('420');
    expect(ui.root.textContent).toContain('另有 140 未跟注');
    // 最小加注 280 超过单街封顶 200：不能给加注构建器，只能给原因。
    expect(ui.byText('加注到')).toBeUndefined();
    expect(ui.root.textContent).toContain('最小加注超过本街封顶');
    // 点跟注确实发出 call。
    call!.click();
    expect(ui.calls).toHaveBeenLastCalledWith('action', [{ action: 'call' }]);
  } finally { await ui.close(); }
});

it('德州面板：够跟但最小加注超过封顶时只给跟注/弃牌，并说明原因', async () => {
  const ui = await mountHoldem({
    phase: 'flop', round: 3, button: 'player', toAct: 'player',
    currentBet: 150, minRaise: 150,
    community: [card(7, 3), card(2, 3), card(4, 0)],
    ai: { cards: [card(4, 3), card(1, 1)], committed: 160, street: 150, acted: true, folded: false, allIn: false },
    player: { cards: [card(12, 0), card(7, 1)], committed: 110, street: 100, acted: false, folded: false, allIn: false },
  });
  try {
    // 可用 890，全押目标 990 超过单街封顶 200 → 没有合法加注，只剩跟注与弃牌。
    expect(ui.byText('跟注 50')).toBeDefined();
    expect(ui.byText('过牌')!.disabled).toBe(true);
    expect(ui.byText('加注到')).toBeUndefined();
    expect(ui.root.textContent).toContain('最小加注超过本街封顶');
  } finally { await ui.close(); }
});

it('德州面板：筹码不够最小加注额时给出不足额全押按钮，点击发出合法加注', async () => {
  const ui = await mountHoldem({
    phase: 'flop', round: 4, button: 'player', toAct: 'player',
    currentBet: 100, minRaise: 100,
    community: [card(7, 3), card(2, 3), card(4, 0)],
    ai: { cards: [card(4, 3), card(1, 1)], committed: 110, street: 100, acted: true, folded: false, allIn: false },
    // 余额 1000 - 已投 940 = 60 可用；本街已投 90 → 全押目标 150 < 最小加注到 200。
    player: { cards: [card(12, 0), card(7, 1)], committed: 940, street: 90, acted: false, folded: false, allIn: false },
  });
  try {
    expect(ui.byText('跟注 10')).toBeDefined();
    const shove = ui.byText('全押到 150');
    expect(shove).toBeDefined();
    expect(ui.byText('加注到')).toBeUndefined();
    shove!.click();
    expect(ui.calls).toHaveBeenLastCalledWith('action', [{ action: 'raise', amount: 150 }]);
  } finally { await ui.close(); }
});

it('德州开局弹手数上限:填了带 handLimit,留空不带', async () => {
  const ui = await mountHoldem(null); // 空桌 → 大厅
  try {
    // 主菜单先选「本地」模式,才出现各游戏卡(面板的 lobbyMode 是模块级状态,可能已在本地页)。
    ui.root.querySelector<HTMLButtonElement>('.mode-grid .game-card button')?.click();
    const heCard = [...ui.root.querySelectorAll('.game-card')].find((c) => (c.textContent ?? '').includes('德州扑克'));
    expect(heCard).toBeDefined();
    heCard!.querySelector<HTMLButtonElement>('button')!.click();
    // 弹窗出现:数字输入 + 开始/取消。
    const input = ui.root.querySelector<HTMLInputElement>('.rules-overlay input.betinput');
    expect(input).not.toBeNull();
    input!.value = '5';
    ui.byText('开始')!.click();
    expect(ui.calls).toHaveBeenLastCalledWith('action', [{ action: 'newgame', game: 'holdem', handLimit: 5 }]);
  } finally { await ui.close(); }
});

it('德州开局弹手数上限:留空 = 不限', async () => {
  const ui = await mountHoldem(null);
  try {
    ui.root.querySelector<HTMLButtonElement>('.mode-grid .game-card button')?.click();
    const heCard = [...ui.root.querySelectorAll('.game-card')].find((c) => (c.textContent ?? '').includes('德州扑克'));
    heCard!.querySelector<HTMLButtonElement>('button')!.click();
    ui.byText('开始')!.click();
    expect(ui.calls).toHaveBeenLastCalledWith('action', [{ action: 'newgame', game: 'holdem' }]);
  } finally { await ui.close(); }
});

it('德州打满手数上限:面板给总结果,不再给「发下一手」', async () => {
  const ui = await mountHoldem({
    phase: 'idle', round: 3, button: 'player', toAct: null, winner: 'player',
    handLimit: 3, matchOver: true,
    ai: { cards: [], committed: 0, street: 0, acted: true, folded: false, allIn: false },
    player: { cards: [], committed: 0, street: 0, acted: true, folded: false, allIn: false },
  });
  try {
    expect(ui.byText('发下一手')).toBeUndefined();
    expect(ui.root.textContent).toContain('本场已打满 3 手');
    expect(ui.root.textContent).toContain('手数上限 3');
  } finally { await ui.close(); }
});
