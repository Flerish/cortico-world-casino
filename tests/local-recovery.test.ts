import { mkdirSync, mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { CASINO_DEFAULTS } from '../src/config.ts';
import { CASINO } from '../src/definition.ts';
import { ibNewState } from '../src/item-blackjack.ts';
import { loadMatches } from '../src/matches.ts';
import { loadSelfReview } from '../src/self-review.ts';
import { loadTable, saveTable } from '../src/table-store.ts';
import { newBlackjackState, newHanafudaState, newHoldemState, newTable } from '../src/table.ts';
import { CasinoWorld } from '../src/world.ts';
import { FakeHost } from './helpers/fake-host.ts';

let scratchDir: string;
let ctx: ReturnType<typeof fakeWorldContext>;
const worlds: CasinoWorld[] = [];
const chips = CASINO_DEFAULTS.startChips;
beforeEach(() => {
  scratchDir = mkdtempSync(join(tmpdir(), 'casino-local-recovery-'));
  ctx = fakeWorldContext(CASINO, { scratchDir });
});
afterEach(async () => {
  for (const world of worlds.splice(0).reverse()) await world.stop();
  rmSync(scratchDir, { recursive: true, force: true });
});

async function start(host = new FakeHost()) {
  const world = new CasinoWorld({ cfg: { ...CASINO_DEFAULTS, dealDelayMs: 0 }, dataDir: ctx.dataDir, botDir: ctx.botDir, timezone: 'UTC' });
  await world.start(host);
  worlds.push(world);
  return world;
}
function act(world: CasinoWorld, action: string, rest: Record<string, unknown> = {}) {
  return world.webUi().invoke!('table', 'action', [{ action, ...rest }]);
}
async function tool(world: CasinoWorld, name: string, args: Record<string, unknown> = {}) {
  const definition = world.tools().find((entry) => entry.name === name)!;
  return definition.handler(args, {} as never);
}
function saved() { return loadTable(ctx.dataDir)!; }

it.each([false, true])('恢复经典 21 点待结算发牌（保险=%s），重启不重复划账', async (insurance) => {
  const table = newTable(chips);
  table.game = table.seatsOwner = 'blackjack';
  table.blackjack = Object.assign(newBlackjackState('dealer'), {
    phase: 'playerActing' as const, bet: 20, dealing: true, holeRevealed: true,
    insurance: insurance ? 10 : 0, insuranceOutcome: insurance ? 'won' as const : 'none' as const,
    hands: [{ cards: [{ rank: 1, suit: 0 }, { rank: insurance ? 9 : 13, suit: 1 }], bet: 20, doubled: false, stood: false, fromSplit: false, outcome: null }],
    dealerCards: [{ rank: insurance ? 1 : 8, suit: 2 }, { rank: 10, suit: 3 }],
  });
  saveTable(ctx.dataDir, table);
  await start();
  const first = saved();
  expect(first.blackjack).toMatchObject({ phase: 'betting', round: 2, history: [{ round: 1 }] });
  expect(first.player.chips).toBe(insurance ? chips : chips + 30);
  await start();
  expect(saved()).toEqual(first);
});

it.each(['preflop', 'flop'] as const)('恢复德州 %s 暂停点，不补发已存在的牌', async (phase) => {
  const table = newTable(chips);
  table.game = table.seatsOwner = 'holdem';
  const holdem = table.holdem = newHoldemState('player');
  holdem.round = 1;
  holdem.phase = phase;
  holdem.community = phase === 'flop' ? [{ rank: 2, suit: 0 }, { rank: 5, suit: 1 }, { rank: 8, suit: 2 }] : [];
  table.drawn = 4 + holdem.community.length;
  saveTable(ctx.dataDir, table);
  await start();
  expect(saved()).toMatchObject({ drawn: table.drawn, holdem: { phase, round: 1, community: holdem.community, toAct: phase === 'preflop' ? 'player' : 'ai' } });
});

it('恢复德州盲注全押的首手，摊牌结算一次', async () => {
  const table = newTable(chips);
  table.game = table.seatsOwner = 'holdem';
  const holdem = table.holdem = newHoldemState('player');
  holdem.round = 1;
  holdem.phase = 'preflop';
  holdem.ai = { ...holdem.ai, cards: [{ rank: 2, suit: 1 }, { rank: 3, suit: 2 }], committed: 10, street: 10 };
  holdem.player = { ...holdem.player, cards: [{ rank: 13, suit: 0 }, { rank: 1, suit: 0 }], committed: 5, street: 5, allIn: true };
  table.player.chips = 5;
  table.shoe = [10, 11, 12, 4, 8].map((rank) => ({ rank, suit: 0 }));
  saveTable(ctx.dataDir, table);
  await start();
  const first = saved();
  expect(first).toMatchObject({ player: { chips: 10 }, holdem: { phase: 'idle', winner: 'player', history: [{ round: 1, pot: 10 }] } });
  await start();
  expect(saved()).toEqual(first);
});

it('花札挂起的二选一按唯一牌号移除已选牌，另一张原样留场', async () => {
  const table = newTable(chips);
  table.game = table.seatsOwner = 'hanafuda';
  const hanafuda = table.hanafuda = newHanafudaState('player');
  const chosen = { rank: 1, suit: 2, id: 2 };
  const keep = { rank: 1, suit: 2, id: 3 };
  const pending = { rank: 1, suit: 0, id: 0 };
  const unrelated = { rank: 10, suit: 1, id: chosen.id };
  Object.assign(hanafuda, { phase: 'playHand', round: 1, pickOwner: 'player', field: [unrelated, chosen, keep], pickCards: [chosen, keep], pendingCard: pending, playerHand: [{ rank: 5, suit: 2, id: 19 }] });
  saveTable(ctx.dataDir, table);
  const world = await start();
  const snapshot = await world.webUi().invoke!('table', 'state', []);
  expect(snapshot).toMatchObject({ hanafudaPickKeys: ['1:2:2', '1:2:3'], hanafudaLastReveal: { card: { r: 1, s: 0, id: 0 }, round: 1, side: 'player' } });
  await act(world, 'hanafudaPick', { index: 0, cardKey: '1:2:2' });
  expect(saved().hanafuda).toMatchObject({ field: [unrelated, keep], pickOwner: null, playerCollect: { kasu: [chosen], light: [pending] } });
});

it.each(['ai', 'player'] as const)('恢复花札空手旧档：%s 跳过出牌，不从山札补牌', async (turnOwner) => {
  const table = newTable(chips);
  table.game = table.seatsOwner = 'hanafuda';
  const h = table.hanafuda = newHanafudaState(turnOwner);
  const card = { rank: 2, suit: 2, id: 0 };
  const remaining = { rank: 3, suit: 2, id: 0 };
  const other = turnOwner === 'ai' ? 'player' : 'ai';
  Object.assign(h, { round: 1, phase: 'playHand', turnOwner, deck: [remaining], [other === 'ai' ? 'aiHand' : 'playerHand']: [card] });
  saveTable(ctx.dataDir, table);
  await start();
  const first = saved();
  expect(first.hanafuda).toMatchObject({ phase: 'playHand', turnOwner: other, deck: [remaining], [turnOwner === 'ai' ? 'aiHand' : 'playerHand']: [], history: [] });
  await start();
  expect(saved()).toEqual(first);
});

it('续玩花札空手且无山札的挂起局，只判一次流局并发下一局', async () => {
  const table = newTable(chips);
  table.seatsOwner = 'hanafuda';
  table.hanafuda = Object.assign(newHanafudaState('player'), { round: 1, phase: 'playHand' as const });
  saveTable(ctx.dataDir, table);
  const world = await start();
  await act(world, 'resume', { game: 'hanafuda' });
  const first = saved();
  expect(first.hanafuda).toMatchObject({ round: 2, history: [{ round: 1, winner: 'draw', aiScore: 0, playerScore: 0 }] });
  await start();
  expect(saved()).toEqual(first);
});

it('无效的新 21 点参数不会归档或改动挂起局', async () => {
  const table = newTable(chips);
  table.blackjack = newBlackjackState('dealer');
  saveTable(ctx.dataDir, table);
  const world = await start();
  await expect(act(world, 'newgame', { game: 'blackjack', dealer: 'invalid' })).rejects.toThrow();
  expect(saved()).toEqual(table);
  expect(loadMatches(ctx.dataDir)).toEqual([]);
});

it.each(['newgame', 'resetmatch'])('%s 只清理道具版，归档使用道具版自身筹码', async (action) => {
  const table = newTable(chips);
  table.game = action === 'resetmatch' ? 'itemb' : null;
  table.seatsOwner = 'itemb';
  table.holdem = newHoldemState('ai');
  table.gameSeats.holdem = { ai: { ...table.ai, chips: 480 }, player: { ...table.player, chips: 520 } };
  const ib = table.itemBlackjack = ibNewState(chips, () => 0.5);
  ib.ai.chips = 321;
  ib.player.chips = 567;
  saveTable(ctx.dataDir, table);
  const world = await start();
  await act(world, action, { game: 'itemb' });
  expect(saved()).toMatchObject({ holdem: table.holdem, gameSeats: { holdem: table.gameSeats.holdem } });
  expect(loadMatches(ctx.dataDir)).toMatchObject([{ aiChips: 321, playerChips: 567, aiNet: 321 - chips, playerNet: 567 - chips, winner: 'player' }]);
  if (action === 'resetmatch') expect(saved()).toMatchObject({ game: null, itemBlackjack: null });
  else expect(saved().itemBlackjack!.ai.chips).not.toBe(321);
});

function pendingHoldemFold(): void {
  const table = newTable(chips);
  table.game = table.seatsOwner = 'holdem';
  const holdem = table.holdem = newHoldemState('ai');
  Object.assign(holdem, {
    round: 1,
    phase: 'preflop' as const,
    toAct: 'ai' as const,
    currentBet: 20,
    minRaise: 20,
    ai: { ...holdem.ai, cards: [{ rank: 2, suit: 0 }, { rank: 3, suit: 0 }], committed: 20, street: 20 },
    player: { ...holdem.player, cards: [{ rank: 4, suit: 1 }, { rank: 5, suit: 1 }], committed: 20, street: 20 },
    pendingEstimate: 0.5,
  });
  saveTable(ctx.dataDir, table);
}

it('德州个人档案写入失败后重启补写一次，筹码与结算事件不重复', async () => {
  pendingHoldemFold();
  const host = new FakeHost();
  const world = await start(host);
  const blocker = join(ctx.dataDir, 'casino-self-review.json.tmp');
  mkdirSync(blocker);
  try {
    await expect(tool(world, 'holdem_act', { action: 'fold' })).rejects.toThrow();
    expect(saved()).toMatchObject({
      ai: { chips: chips - 20 },
      holdem: { phase: 'idle', winner: 'player', history: [{ settlementId: expect.any(String), delta: -20 }] },
      pendingSettlement: { settlementId: expect.any(String), review: { game: 'holdem' } },
    });
    expect(loadSelfReview(ctx.dataDir).holdem).toEqual([]);
    expect(host.events.filter((event) => event.type === 'holdem.result')).toHaveLength(0);
  } finally {
    rmdirSync(blocker);
  }
  await start();
  const first = saved();
  const reviews = loadSelfReview(ctx.dataDir).holdem;
  expect(first.pendingSettlement).toBeUndefined();
  expect(reviews).toHaveLength(1);
  expect(reviews[0]!.settlementId).toBe(first.holdem!.history[0]!.settlementId);
  expect(first.ai.chips).toBe(chips - 20);
  await start();
  expect(saved()).toEqual(first);
  expect(loadSelfReview(ctx.dataDir).holdem).toEqual(reviews);
});

it('德州桌面事务写入失败时保留已结算事务，重试只恢复一次', async () => {
  pendingHoldemFold();
  const host = new FakeHost();
  const world = await start(host);
  const blocker = join(ctx.dataDir, 'casino-table.json.tmp');
  mkdirSync(blocker);
  try {
    await expect(tool(world, 'holdem_act', { action: 'fold' })).rejects.toThrow();
    expect(saved()).toMatchObject({ holdem: { phase: 'preflop', winner: null }, ai: { chips } });
    expect(host.events.filter((event) => event.type === 'holdem.result')).toHaveLength(0);
  } finally {
    rmdirSync(blocker);
  }
  await tool(world, 'casino_table', { action: 'status' });
  const first = saved();
  const reviews = loadSelfReview(ctx.dataDir).holdem;
  expect(first).toMatchObject({ ai: { chips: chips - 20 }, holdem: { winner: 'player', history: [{ settlementId: expect.any(String) }] } });
  expect(first.pendingSettlement).toBeUndefined();
  expect(reviews).toHaveLength(1);
  expect(host.events.filter((event) => event.type === 'holdem.result')).toHaveLength(0);
  await start();
  expect(saved()).toEqual(first);
  expect(loadSelfReview(ctx.dataDir).holdem).toEqual(reviews);
});

it('德州施压对局结算时桌面写入失败，重试与重启后施压统计只累计一次', async () => {
  pendingHoldemFold();
  const host = new FakeHost();
  const world = await start(host);
  await tool(world, 'holdem_act', { action: 'raise', amount: 40 }); // AI 施压，轮到{{owner}}
  const blocker = join(ctx.dataDir, 'casino-table.json.tmp');
  mkdirSync(blocker);
  try {
    await expect(act(world, 'fold')).rejects.toThrow();
    // 结算已在内存完成但桌面没落盘：存档仍是结算前的样子。
    expect(saved()).toMatchObject({ holdem: { phase: 'preflop', winner: null } });
    expect(saved().holdem!.pressureStats).toBeUndefined();
    expect(host.events.filter((event) => event.type === 'holdem.result')).toHaveLength(0);
  } finally {
    rmdirSync(blocker);
  }
  await tool(world, 'casino_table', { action: 'status' });
  const first = saved();
  expect(first).toMatchObject({ holdem: { winner: 'ai', pressureStats: { hands: 1, wonByFold: 1 } } });
  await start();
  expect(saved()).toEqual(first);
});

it('场次文件写入失败后重启补写，重复重启不会新增第二条归档', async () => {
  const table = newTable(chips);
  table.game = table.seatsOwner = 'blackjack';
  table.blackjack = newBlackjackState('dealer');
  saveTable(ctx.dataDir, table);
  const world = await start();
  const blocker = join(ctx.dataDir, 'casino-matches.json.tmp');
  mkdirSync(blocker);
  try {
    await expect(act(world, 'resetmatch')).rejects.toThrow();
    expect(saved()).toMatchObject({ game: null, blackjack: null, pendingMatchArchive: { archiveId: expect.any(String) } });
    expect(loadMatches(ctx.dataDir)).toEqual([]);
  } finally {
    rmdirSync(blocker);
  }
  await start();
  const matches = loadMatches(ctx.dataDir);
  expect(matches).toHaveLength(1);
  await start();
  expect(loadMatches(ctx.dataDir)).toEqual(matches);
});
