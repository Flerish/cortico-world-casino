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
async function mountHoldem(tablePatch: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), 'casino-holdem-webui-'));
  const world = new CasinoWorld({ cfg: { ...CASINO_DEFAULTS, dealDelayMs: 0, proactiveInvite: false }, dataDir: dir, botDir: dir, timezone: 'UTC' });
  const dom = new JSDOM('<main id="panel"></main>', { url: 'http://localhost/' });
  const root = dom.window.document.getElementById('panel')!;
  const abort = new dom.window.AbortController();
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('window', dom.window);

  const table = newTable(CASINO_DEFAULTS.startChips);
  table.game = table.seatsOwner = 'holdem';
  table.holdem = Object.assign(newHoldemState('player'), tablePatch) as typeof table.holdem;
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
