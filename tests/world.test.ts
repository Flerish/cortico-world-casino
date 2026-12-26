import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ToolCallContext } from 'cortico/core/types.ts';
import { dryMountWorld, fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import { bestPokerHand, comparePokerHands } from '../src/cards.ts';
import { CASINO } from '../src/definition.ts';
import { CasinoWorld } from '../src/world.ts';
import { CASINO_DEFAULTS, type CasinoConfigSection } from '../src/config.ts';
import { newHoldemState, newSeat, type BlackjackState, type HoldemState, type OldMaidState, type TableState } from '../src/table.ts';
import { loadTable } from '../src/table-store.ts';
import { loadSelfReview } from '../src/self-review.ts';
import { readOwnerLabel } from '../src/model-text.ts';
import type { Card } from '../src/cards.ts';
import { FakeHost } from './helpers/fake-host.ts';

describe('德州动作契约', () => {
  it.each(['bet', 'raise'] as const)('%s 非法金额不改桌面、估值或回合，随后可正常行动', async action => {
    rigTable({ game: 'holdem', holdem: { button: 'ai' } });
    const world = worldWith(zeroRng);
    const host = new FakeHost();
    await world.start(host);
    try {
      await act(world, 'deal');
      if (action === 'bet') {
        await tool(world, 'holdem_act', { action: 'call', winRate: 42 });
        await act(world, 'check');
        await act(world, 'check');
      }
      const before = loadTable(dataDir())!;
      const events = host.events.length;
      const wrong = action === 'bet' ? 'raise' : 'bet';
      expect(await tool(world, 'holdem_act', { action: wrong, amount: 20 })).toContain(`用 ${action}`);
      for (const amount of [20.9, '20', [20], true, null, undefined, -1, 0, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
        expect(await tool(world, 'holdem_act', { action, amount, winRate: 99 })).toContain('正安全整数');
        expect(loadTable(dataDir())!).toEqual(before);
      }
      expect(host.events).toHaveLength(events);
      await tool(world, 'holdem_act', { action, amount: 20 });
      const after = loadTable(dataDir())!.holdem!;
      expect(after.actionLog).toHaveLength(before.holdem!.actionLog!.length + 1);
      expect(after.ai.street).toBe(20);
      expect(after.toAct).toBe('player');
      expect(after.pendingEstimate).toBe(before.holdem!.pendingEstimate);
    } finally { await world.stop(); }
  });

  it.each([
    { button: 'player', chips: 50, ai: 1000, target: 50, hint: '对方已全押', pay: 40 },
    { button: 'ai', chips: 50, ai: 1000, target: 50, hint: '对方已全押', pay: 40 },
    { button: 'player', chips: 1000, ai: 1000, target: 150, hint: '最小加注超过', pay: 140 },
    { button: 'player', chips: 1000, ai: 1000, target: 200, hint: '已达封顶', pay: 190 },
    { button: 'player', chips: 1000, ai: 30, target: 50, hint: '筹码不足', pay: 20 },
  ] as const)('状态与回合通知只允许跟注弃牌：$button $hint', async ({ button, chips, ai, target, hint, pay }) => {
    rigTable({ game: 'holdem', playerChips: chips, aiChips: ai, holdem: { button } });
    const world = worldWith(zeroRng);
    const host = new FakeHost();
    await world.start(host);
    try {
      await act(world, 'deal');
      if (button === 'ai') await tool(world, 'holdem_act', { action: 'call' });
      await act(world, 'raise', { amount: target });
      const status = await tool(world, 'casino_table', { action: 'status' });
      const event = host.events.filter(e => e.type === 'holdem.turn').at(-1)!.text;
      const before = loadTable(dataDir())!;
      const error = await tool(world, 'holdem_act', { action: 'raise', amount: 200, winRate: 99 });
      for (const text of [status, event, error]) {
        const line = text.split('\n').find(s => s.includes('可选动作'));
        expect(line).toContain(hint);
        expect(line).toContain(`fold / call ${pay}`);
        expect(line).not.toMatch(/check|raise|bet/);
      }
      expect(loadTable(dataDir())!).toEqual(before);
    } finally { await world.stop(); }
  });

  it.each(['zh', 'en'])('状态与回合通知一致显示盲注赔率及合法尺度（%s）', async (language) => {
    const deploymentDir = join(scratchDir, 'deployment');
    mkdirSync(deploymentDir, { recursive: true });
    writeFileSync(join(deploymentDir, 'config.json'), JSON.stringify({ language }), 'utf8');
    rigTable({ game: 'holdem', holdem: { button: 'ai' } });
    const world = worldWith(zeroRng);
    const host = new FakeHost();
    await world.start(host);
    const status = () => tool(world, 'casino_table', { action: 'status' });
    try {
      await act(world, 'deal');
      const turn = host.events.filter(e => e.type === 'holdem.turn').at(-1)!.text;
      for (const text of [turn, await status()]) {
        expect(text).toContain(language === 'en' ? 'Pot odds' : '底池赔率');
        expect(text).toContain('15:5');
        expect(text).toContain('25.0%');
        expect(text).toContain('SPR 49.50');
        expect(text).toContain(language === 'en' ? 'raise to 20 (street total; pay 15' : 'raise 到 20（本街总额，本次再付 15');
      }
      await tool(world, 'holdem_act', { action: 'call' });
      expect(await status()).not.toContain('SPR');
      await act(world, 'fold');
      expect(await status()).not.toContain('SPR');
    } finally { await world.stop(); }
  });

  it('大盲无欠注时可过牌或不足额全押，历史按需展示公开流水且兼容旧手', async () => {
    rigTable({ game: 'holdem', aiChips: 15 });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    try {
      await act(world, 'deal');
      await act(world, 'call');
      expect(await tool(world, 'casino_table', { action: 'status' })).toContain('fold / check / raise 15');
      await tool(world, 'holdem_act', { action: 'raise', amount: 15 });
      await act(world, 'fold');
      const history = (actions: boolean) => tool(world, 'casino_table', { action: 'history', includeActions: actions });
      const summary = await history(false);
      expect(summary).not.toContain('公开行动线');
      const detail = await history(true);
      expect(detail).toContain('加注 +5 (to 15)');
      expect(detail).not.toMatch(/底牌|本场对手|[♠♥♦♣]/);
      const record = loadTable(dataDir())!.holdem!.history[0]!;
      delete record.actionLog;
      await world.stop();
      rigTable({ game: 'holdem', holdem: { history: [record] } });
      await world.start(new FakeHost());
      expect(await history(true)).toBe(summary);
    } finally { await world.stop(); }
  });
});

describe('德州施压记录', () => {
  it('AI 主动下注后对手弃牌只记收池结果:状态与结算事件一致,面板快照和每手记录不带施压信息', async () => {
    rigTable({ game: 'holdem' });
    const world = worldWith(zeroRng);
    const host = new FakeHost();
    await world.start(host);
    try {
      await act(world, 'deal');
      expect(await tool(world, 'casino_table', { action: 'status' })).not.toContain('本场施压记录');
      await act(world, 'call');
      await tool(world, 'holdem_act', { action: 'check' }); // 进翻牌,AI(非庄位)先行动
      expect(host.events.filter(e => e.type === 'holdem.turn').at(-1)!.text).not.toContain('本场施压记录');
      await tool(world, 'holdem_act', { action: 'bet', amount: 20 }); // AI 施压
      await act(world, 'fold'); // {{owner}} 弃牌
      const status = await tool(world, 'casino_table', { action: 'status' });
      expect(status).toContain('本场施压记录(你主动下注/加注过的对局,只记结果):共 1 手——对手弃牌收池 1、你随后弃牌 0、进入摊牌 0(赢 0、被更强牌击败 0、平分 0)。样本较少,不作强结论。');
      expect(status).not.toContain('摊牌时你的成牌');
      expect(status).toContain('伙伴底牌 2 张(背面)'); // 弃牌局仍不亮 AI 底牌
      expect(host.events.filter(e => e.type === 'holdem.result').at(-1)!.text).toContain('施压记录:本手你主动下注/加注过——对手弃牌,你收池。');
      // 主人动作的通知只报动作本身。
      expect(host.events.filter(e => e.type === 'holdem.action').some(e => e.text.includes('施压记录'))).toBe(false);
      const saved = loadTable(dataDir())!.holdem!;
      const zeros = Array.from({ length: 9 }, () => ({ won: 0, lost: 0, tied: 0 }));
      expect(saved.pressureStats).toEqual({ hands: 1, wonByFold: 1, foldedLater: 0, showdownWon: 0, showdownLost: 0, showdownTied: 0, made: zeros });
      // 每手记录不加字段:统计可由已保存的流水与摊牌结果复算。
      expect(Object.keys(saved.history[0]!).sort()).toEqual(['actionLog', 'aiHole', 'at', 'board', 'by', 'delta', 'playerHole', 'pot', 'round', 'settlementId', 'winner']);
      // 面板快照不下发这段模型侧文字。
      expect(JSON.stringify(await omState(world))).not.toContain('施压记录');
    } finally { await world.stop(); }
  });

  it.each(['zh', 'en'])('AI 下注被跟到摊牌后落败:记被更强牌击败与成牌类别,下一手只在翻牌前回合事件带一次（%s）', async (language) => {
    const deploymentDir = join(scratchDir, 'deployment');
    mkdirSync(deploymentDir, { recursive: true });
    writeFileSync(join(deploymentDir, 'config.json'), JSON.stringify({ language }), 'utf8');
    // 沿用「限注跟注打满四街」的牌靴:AI 只有高牌 Q,摊牌输给{{owner}}的 A 高同花。
    const used: Card[] = [
      card(1, 0), card(11, 1), card(13, 0), card(12, 1),
      card(2, 0), card(3, 0), card(4, 0), card(5, 0), card(9, 1),
    ];
    const rest: Card[] = [];
    for (let suit = 0; suit < 4; suit++) {
      for (let rank = 1; rank <= 13; rank++) {
        if (!used.some((c) => c.rank === rank && c.suit === suit)) rest.push(card(rank, suit));
      }
    }
    rigTable({ game: 'holdem', shoe: [...used, ...rest] });
    const world = worldWith(zeroRng);
    const host = new FakeHost();
    await world.start(host);
    try {
      await act(world, 'deal');
      await act(world, 'call');
      await tool(world, 'holdem_act', { action: 'check' });
      await tool(world, 'holdem_act', { action: 'bet', amount: 20 }); // 翻牌 AI 施压
      await act(world, 'call');
      await tool(world, 'holdem_act', { action: 'check' });
      await act(world, 'check');
      await tool(world, 'holdem_act', { action: 'check' });
      await act(world, 'check'); // 摊牌,{{owner}} 赢
      const facts = language === 'en' ? 'Pressure record this match' : '本场施压记录';
      const expected = language === 'en'
        ? 'Pressure record this match (hands where you bet or raised; outcomes only): 1 hand - opponent folded and you took the pot 0, you folded later 0, went to showdown 1 (won 0, beaten by a stronger hand 1, split 0); your shown hand at showdown: high card 0W/1L. Small sample; no strong conclusion.'
        : '本场施压记录(你主动下注/加注过的对局,只记结果):共 1 手——对手弃牌收池 0、你随后弃牌 0、进入摊牌 1(赢 0、被更强牌击败 1、平分 0);摊牌时你的成牌:高牌 0胜1负。样本较少,不作强结论。';
      expect(await tool(world, 'casino_table', { action: 'status' })).toContain(expected);
      expect(host.events.filter(e => e.type === 'holdem.result').at(-1)!.text)
        .toContain(language === 'en' ? 'Pressure record: you bet or raised this hand - beaten by a stronger hand at showdown.' : '施压记录:本手你主动下注/加注过——摊牌被更强牌击败。');
      const stats = loadTable(dataDir())!.holdem!.pressureStats!;
      expect(stats).toMatchObject({ hands: 1, showdownLost: 1 });
      expect(stats.made[0]).toEqual({ won: 0, lost: 1, tied: 0 });
      // 下一手庄位轮到 AI:翻牌前轮到 AI 的事件带一次,翻牌后不再重复。
      const before = host.events.length;
      await act(world, 'deal');
      const turns = () => host.events.slice(before).filter(e => e.type === 'holdem.turn').map(e => e.text);
      expect(turns()).toHaveLength(1);
      expect(turns()[0]).toContain(facts);
      await tool(world, 'holdem_act', { action: 'call' });
      await act(world, 'check'); // 翻牌前大盲过牌 → 翻牌,{{owner}} 先行动
      await act(world, 'check'); // 轮到 AI
      expect(turns()).toHaveLength(2);
      expect(turns()[1]).not.toContain(facts);
      expect(loadTable(dataDir())!.holdem!.pressureStats).toEqual(stats);
    } finally { await world.stop(); }
  });

  it('AI 施压后被反加注选择弃牌:记随后弃牌,不记牌力', async () => {
    rigTable({ game: 'holdem' });
    const world = worldWith(zeroRng);
    const host = new FakeHost();
    await world.start(host);
    try {
      await act(world, 'deal');
      await act(world, 'call');
      await tool(world, 'holdem_act', { action: 'check' });
      await tool(world, 'holdem_act', { action: 'bet', amount: 20 }); // AI 施压
      await act(world, 'raise', { amount: 40 }); // {{owner}} 反加注
      const receipt = await tool(world, 'holdem_act', { action: 'fold' }); // AI 弃牌
      expect(receipt).toContain('施压记录:本手你主动下注/加注过——你随后弃牌。');
      expect(receipt).not.toContain('成牌:');
      expect(await tool(world, 'casino_table', { action: 'status' })).toContain('共 1 手——对手弃牌收池 0、你随后弃牌 1、进入摊牌 0');
      expect(loadTable(dataDir())!.holdem!.pressureStats).toMatchObject({ hands: 1, foldedLater: 1, wonByFold: 0 });
    } finally { await world.stop(); }
  });

  it('旧存档没有施压统计时不显示;连续施压收池逐手累计,满 10 手后不再提示样本较少', async () => {
    rigTable({ game: 'holdem' });
    const file = join(dataDir(), 'casino-table.json');
    const legacy = JSON.parse(readFileSync(file, 'utf8')) as TableState;
    delete legacy.holdem!.pressureStats;
    writeFileSync(file, JSON.stringify(legacy), 'utf8');
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    try {
      const status = () => tool(world, 'casino_table', { action: 'status' });
      expect(await status()).not.toContain('本场施压记录');
      for (let hand = 1; hand <= 10; hand++) {
        await act(world, 'deal');
        // 小盲先行动:AI 坐庄就直接加注,否则先让{{owner}}跟注再由 AI 加注。
        if ((await omState(world)).button === 'ai') await tool(world, 'holdem_act', { action: 'raise', amount: 20 });
        else {
          await act(world, 'call');
          await tool(world, 'holdem_act', { action: 'raise', amount: 20 });
        }
        await act(world, 'fold');
        const text = await status();
        expect(text).toContain(`共 ${hand} 手——对手弃牌收池 ${hand}、你随后弃牌 0、进入摊牌 0`);
        expect(text.includes('样本较少,不作强结论')).toBe(hand < 10);
      }
      expect(loadTable(dataDir())!.holdem!.pressureStats).toMatchObject({ hands: 10, wonByFold: 10 });
    } finally { await world.stop(); }
  });
});

const CALL = {} as ToolCallContext;

/** rng 恒返 0:抽牌永远抽对方手里的第一张(结果完全可预测)。 */
const zeroRng = () => 0;

let scratchDir: string;
beforeEach(() => { scratchDir = mkdtempSync(join(tmpdir(), 'casino-world-')); });
afterEach(() => rmSync(scratchDir, { recursive: true, force: true }));

function dataDir(): string {
  return join(scratchDir, 'deployment', 'data');
}

function card(rank: number, suit: number): Card {
  return { rank, suit };
}

/** 预写一张牌桌:按补丁拼出三游戏结构,牌靴与筹码可覆盖。 */
function rigTable(patch: {
  game?: 'blackjack' | 'oldmaid' | 'holdem' | null;
  blackjack?: Partial<BlackjackState>;
  oldmaid?: Partial<OldMaidState>;
  holdem?: Partial<HoldemState>;
  shoe?: Card[];
  aiChips?: number;
  playerChips?: number;
}): void {
  const dir = dataDir();
  mkdirSync(dir, { recursive: true });
  const state: TableState = {
    version: 1,
    game: patch.game ?? null,
    blackjack: patch.game === 'blackjack'
      ? {
          phase: 'betting',
          aiRole: 'dealer',
          round: 1,
          bet: 0,
          insurance: 0,
          insuranceOutcome: 'none',
          hands: [],
          activeHand: 0,
          dealerCards: [],
          holeRevealed: false,
          dealerActing: false,
          history: [],
          ...(patch.blackjack ?? {}),
        }
      : null,
    oldmaid: patch.game === 'oldmaid'
      ? {
          aiHand: [],
          playerHand: [],
          discards: [],
          hiddenCard: null,
          turnOwner: 'player',
          winner: null,
          score: { ai: 0, player: 0 },
          history: [],
          ...(patch.oldmaid ?? {}),
        }
      : null,
    hanafuda: null,
    itemBlackjack: null,
    ai: { ...newSeat(patch.aiChips ?? 1000), chips: patch.aiChips ?? 1000 },
    player: { ...newSeat(patch.playerChips ?? 1000), chips: patch.playerChips ?? 1000 },
    shoe: patch.shoe ?? [],
    holdem: patch.game === 'holdem'
      ? {
          ...newHoldemState('player'),
          ...(patch.holdem ?? {}),
        }
      : null,
    drawn: 0,
    gameSeats: {},
    seatsOwner: null,
  };
  writeFileSync(join(dir, 'casino-table.json'), JSON.stringify(state), 'utf8');
}

function worldWith(rng?: () => number, cfgPatch: Partial<typeof CASINO_DEFAULTS> = {}): CasinoWorld {
  const ctx = fakeWorldContext(CASINO, { scratchDir });
  // 测试不要发牌停顿;单独测节奏时在 cfgPatch 里覆盖。
  Object.assign(ctx.cfg, { dealDelayMs: 0, ...cfgPatch });
  return new CasinoWorld({ cfg: ctx.cfg, timezone: 'Asia/Shanghai', dataDir: ctx.dataDir, botDir: ctx.botDir, rng, firstMoverRng: () => 0.9 });
}

async function tool(world: CasinoWorld, name: string, args: Record<string, unknown>): Promise<string> {
  const def = world.tools().find((t) => t.name === name)!;
  return String(await def.handler(args, CALL));
}

type Snap = Record<string, unknown> & {
  game: 'blackjack' | 'oldmaid' | 'holdem' | null;
  phase?: string;
  aiRole?: string;
  ai: { chips: number };
  player: { chips: number };
  holeCount?: number;
  holeRevealed?: boolean;
  dealerVisibleTotal?: number | null;
  hands?: Array<{ cards: string[]; total: number | null; outcome: string | null }>;
  turnOwner?: string;
  winner?: string | null;
  playerHandCount?: number;
  aiHandCount?: number;
  discardPairs?: number;
  playerCards?: string[];
  oldmaid?: {
    winner: 'ai' | 'player' | null;
    score: { ai: number; player: number };
    hiddenCard?: string | null;
  };
  // ── 德州 ──
  button?: 'ai' | 'player';
  toAct?: 'ai' | 'player' | null;
  revealHole?: boolean;
  byFold?: boolean;
  pot?: number;
  currentBet?: number;
  community?: string[];
  aiCards?: string[] | null;
  aiHoleCount?: number;
  aiCommitted?: number;
  playerCommitted?: number;
  aiFolded?: boolean;
  lastHoldem?: { winner: string; by: string; pot: number; delta: number; aiMade?: string; playerMade?: string } | null;
};

async function act(world: CasinoWorld, action: string, extra: Record<string, unknown> = {}): Promise<Snap> {
  return (await world.webUi().invoke!('table', 'action', [{ action, ...extra }])) as Snap;
}

async function omState(world: CasinoWorld): Promise<Snap> {
  return (await world.webUi().invoke!('table', 'state', [])) as Snap;
}

describe('Casino World(21 点 + 抽鬼牌)', () => {
  it('干装载不报失败:装载器会接受它', async () => {
    const report = await dryMountWorld(CASINO, { scratchDir });
    expect(report.failures).toEqual([]);
  });

  it('道具版:兜底结算只发一次，事件包含宿主要求的元数据', async () => {
    const world = worldWith(zeroRng);
    const host = new FakeHost();
    await world.start(host);
    try {
      const started = await act(world, 'newgame', { game: 'itemb' });
      const turn = host.events.findIndex((event) => event.type === 'itemb.turn');
      expect(turn).toBeGreaterThanOrEqual(0);
      expect(host.pushOpts[turn]).toEqual({ trigger: 'flush' });
      expect(host.events[turn]).toMatchObject({ ts: expect.any(String), source: world.id, origin: 'internal', senderKey: world.id });
      await expect(act(world, 'ib-decide', { choice: 0 })).rejects.toThrow();
      expect((await omState(world)).version).toBe(started.version);
      await act(world, 'ib-decide', { choice: 'fold' });
      (world as unknown as { itembFallbackPlay(): void }).itembFallbackPlay();
      const settled = host.events.filter((event) => event.type === 'itemb.result');
      expect(settled).toHaveLength(1);
      expect(settled[0]).toMatchObject({ ts: expect.any(String), source: world.id, origin: 'internal', senderKey: world.id });
      expect(host.pushOpts[host.events.indexOf(settled[0]!)]).toEqual({ trigger: 'debounce' });
    } finally {
      await world.stop();
    }
  });

  it('道具版:状态与结算按座位点名,不拿庄/闲当座位代称', async () => {
    const world = worldWith(zeroRng);
    const host = new FakeHost();
    await world.start(host);
    try {
      const owner = readOwnerLabel(join(scratchDir, 'no-such-bot'), 'zh');
      await act(world, 'newgame', { game: 'itemb' });
      // zeroRng 开局 AI 坐庄:状态应直接说「庄家:你」。
      expect(await tool(world, 'casino_itemb', { action: 'status' })).toContain('庄家:你;');
      // 改成主人坐庄、AI 做闲家,再由主人弃牌:赢家是不坐庄的 AI。
      (world as unknown as { state: { itemBlackjack: { banker: 'ai' | 'player' } } | null }).state!.itemBlackjack.banker = 'player';
      const status = await tool(world, 'casino_itemb', { action: 'status' });
      expect(status).toContain(`庄家:${owner};`);
      expect(status).not.toMatch(/庄家:(庄家|闲家)/);
      await act(world, 'ib-decide', { choice: 'fold' });
      await tool(world, 'casino_itemb', { action: 'decide', choice: 'stand' });
      const settled = host.events.filter((event) => event.type === 'itemb.result');
      expect(settled).toHaveLength(1);
      expect(settled[0]!.text).toContain('你 赢下');
      expect(settled[0]!.text).not.toMatch(/第 庄家|庄家 赢下/);
    } finally {
      await world.stop();
    }
  });

  it('道具版:状态给出合计、爆牌率、双方道具与加注/跟注金额;轮到你的事件自带局面', async () => {
    const world = worldWith(zeroRng);
    const host = new FakeHost();
    await world.start(host);
    try {
      await act(world, 'newgame', { game: 'itemb' });
      const status = await tool(world, 'casino_itemb', { action: 'status' });
      expect(status).toContain('你的合计:');
      expect(status).toMatch(/再抽一张会爆牌的概率:\d+%/);
      // 规则:道具全程公开陈列——双方手上的道具都点名。
      expect(status).toMatch(/你的道具:.+/);
      expect(status).toMatch(/对方手上的道具\(公开陈列\):.+/);
      expect(status).toMatch(/对方明牌合计:\d+/);
      // 事件直接带局面:模型不必先调 status。
      const turn = host.events.filter((event) => event.type === 'itemb.turn').at(-1)!;
      expect(turn.text).toContain('你的合计:');
      expect(turn.text).not.toContain('先用 casino_itemb 的 status');
      // 主人坐庄:双方停牌、不用道具后主人先加注,AI 作为被加注方要知道跟多少。
      (world as unknown as { state: { itemBlackjack: { banker: 'ai' | 'player' } } | null }).state!.itemBlackjack.banker = 'player';
      await act(world, 'ib-decide', { choice: 'stand' });
      await tool(world, 'casino_itemb', { action: 'decide', choice: 'stand' });
      await act(world, 'ib-use', { uses: [] });
      await tool(world, 'casino_itemb', { action: 'use', uses: [] });
      await act(world, 'ib-raise', { amount: 20 });
      expect(await tool(world, 'casino_itemb', { action: 'status' })).toContain('需跟:20(你的筹码 990,');
    } finally {
      await world.stop();
    }
  });

  // ── 21 点 ──

  it('21 点:选庄开手后庄家一亮一暗;停牌后引擎按规则打并结算', async () => {
    rigTable({ shoe: [card(2, 0), card(3, 0), card(4, 0), card(5, 0), card(6, 0), card(7, 0)] });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    let snap = await act(world, 'newgame', { game: 'blackjack', dealer: 'ai' });
    expect(snap.game).toBe('blackjack');
    expect(snap.phase).toBe('betting');
    snap = await act(world, 'bet', { amount: 50 });
    expect(snap.phase).toBe('playerActing');
    expect(snap.hands![0]!.total).toBe(5);
    expect(snap.holeCount).toBe(1);
    snap = await act(world, 'stand');
    // 庄家翻 ♠5 → 9 <17 → 补 ♠6(15) → 补 ♠7(22) 爆 → 闲家 5 点也赢
    expect(snap.phase).toBe('betting');
    expect(snap.holeRevealed).toBe(true);
    expect(snap.player.chips).toBe(1050);
    expect(snap.ai.chips).toBe(950);
    await world.stop();
  });

  it('21 点:AI 闲家行动回执附基本策略参考,偏离记入结算、存档与历史', async () => {
    // AI 闲家:10♠ 6♥ = 硬 16,庄家明牌 10♣;表为投降(R)。AI 偏要要牌,补 10♦ 爆牌(26)。
    rigTable({ shoe: [card(10, 0), card(6, 1), card(10, 2), card(7, 3), card(10, 4)] });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'blackjack', dealer: 'player' });
    const receipt = await tool(world, 'casino_player', { action: 'bet', amount: 50 });
    expect(receipt).toContain('基本策略参考');
    expect(receipt).toContain('硬 16 对 10 → 投降(R)');
    // 状态查询也附同一行参考
    expect(await tool(world, 'casino_table', { action: 'status' })).toContain('硬 16 对 10 → 投降(R)');
    const settled = await tool(world, 'casino_player', { action: 'hit' });
    expect(settled).toContain('本手基本策略一致:0/1');
    expect(settled).toContain('硬 16 对 10:选了要牌,表为投降(R)');
    expect(settled).toContain('本场基本策略一致:0/1');
    const state = (world as unknown as { state: TableState }).state;
    expect(state.blackjack!.strategyStats).toEqual({ decisions: 1, matched: 0 });
    expect(state.blackjack!.history[0]!.strategy).toEqual({ decisions: 1, matched: 0 });
    expect(state.blackjack!.history[0]!.deviations).toHaveLength(1);
    expect(state.blackjack!.history[0]!.deviations![0]).toMatchObject({ action: 'hit', base: 'surrender', code: 'R', kind: 'hard', total: 16, up: 10 });
    expect(await tool(world, 'casino_table', { action: 'history' })).toContain('(基本策略 0/1)');
    await world.stop();
  });

  it('21 点:照基本策略投降记一致,本场累计跨手累加', async () => {
    rigTable({ shoe: [card(10, 0), card(6, 1), card(10, 2), card(7, 3), card(10, 1), card(6, 2), card(10, 3), card(7, 0)] });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'blackjack', dealer: 'player' });
    expect(await tool(world, 'casino_player', { action: 'bet', amount: 50 })).toContain('硬 16 对 10 → 投降(R)');
    const first = await tool(world, 'casino_player', { action: 'surrender' });
    expect(first).toContain('本手基本策略一致:1/1');
    expect(first).toContain('本场基本策略一致:1/1');
    expect(first).not.toContain('偏离基准');
    // 同一场第二手(牌靴顺序仍是 10,6,10,7)照表投降 → 本场累计 2/2
    expect(await tool(world, 'casino_player', { action: 'bet', amount: 50 })).toContain('硬 16 对 10 → 投降(R)');
    const second = await tool(world, 'casino_player', { action: 'surrender' });
    expect(second).toContain('本手基本策略一致:1/1');
    expect(second).toContain('本场基本策略一致:2/2');
    const state = (world as unknown as { state: TableState }).state;
    expect(state.blackjack!.strategyStats).toEqual({ decisions: 2, matched: 2 });
    expect(state.blackjack!.history).toHaveLength(2);
    expect(state.blackjack!.history.every((r) => r.strategy?.matched === 1 && r.deviations === undefined)).toBe(true);
    await world.stop();
  });

  it('21 点:行动回执附引擎胜率与爆牌参考,winRate 自估写入结算、存档与累计', async () => {
    rigTable({ shoe: [card(10, 0), card(6, 1), card(10, 2), card(7, 3), card(10, 4)] });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'blackjack', dealer: 'player' });
    const receipt = await tool(world, 'casino_player', { action: 'bet', amount: 50 });
    expect(receipt).toContain('胜率参考');
    // 硬 16 对 10:平局 0,未见 49 张里 29 张会爆牌 → 59%
    expect(receipt).toMatch(/现在停牌 赢 \d+%、平 0%、输 \d+%;再要一张爆牌 59%/);
    expect(await tool(world, 'casino_table', { action: 'status' })).toContain('再要一张爆牌 59%');
    // 非法 winRate 直接拒绝,不消耗手牌
    expect(await tool(world, 'casino_player', { action: 'hit', winRate: 120 })).toContain('winRate 要填 0 到 100');
    const settled = await tool(world, 'casino_player', { action: 'hit', winRate: 35 });
    expect(settled).toContain('胜率自估:本手估 35%,实际 0%');
    expect(settled).toContain('本场胜率自估:1 手,平均自估 35%,实际 0%');
    expect(settled).toContain('本手基本策略一致:0/1');
    const state = (world as unknown as { state: TableState }).state;
    expect(state.blackjack!.history[0]!.estimates).toEqual([{ predicted: 0.35, actual: 0 }]);
    expect(state.blackjack!.history[0]!.deviations![0]).toMatchObject({ action: 'hit', base: 'surrender', estimate: 0.35 });
    expect(state.blackjack!.estimateStats).toEqual({ samples: 1, predictedSum: 0.35, actualSum: 0 });
    await world.stop();
  });

  it('21 点:自估与实际赢下对照,本场累计跨手累加', async () => {
    // 第一手 20 对 6(庄家 6+7+5=18),停牌赢:自估 85%,实际 100%。
    // 第二手硬 16 对 10 投降:自估 20%,实际 0%;本场 2 手平均自估 53%(52.5 四舍五入),实际 50%。
    rigTable({ shoe: [card(10, 0), card(10, 1), card(6, 2), card(7, 3), card(5, 0), card(10, 1), card(6, 2), card(10, 3), card(7, 0)] });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'blackjack', dealer: 'player' });
    const receipt = await tool(world, 'casino_player', { action: 'bet', amount: 50 });
    expect(receipt).toContain('对 10 对 6 → 停牌(S)');
    expect(receipt).toContain('胜率参考');
    const first = await tool(world, 'casino_player', { action: 'stand', winRate: 85 });
    expect(first).toContain('本手基本策略一致:1/1');
    expect(first).toContain('胜率自估:本手估 85%,实际 100%');
    expect(first).toContain('本场胜率自估:1 手,平均自估 85%,实际 100%');
    expect(await tool(world, 'casino_player', { action: 'bet', amount: 50 })).toContain('硬 16 对 10 → 投降(R)');
    const second = await tool(world, 'casino_player', { action: 'surrender', winRate: 20 });
    expect(second).toContain('胜率自估:本手估 20%,实际 0%');
    expect(second).toContain('本场胜率自估:2 手,平均自估 53%,实际 50%');
    const state = (world as unknown as { state: TableState }).state;
    expect(state.blackjack!.estimateStats).toEqual({ samples: 2, predictedSum: 1.05, actualSum: 1 });
    expect(state.blackjack!.history[0]!.estimates).toEqual([{ predicted: 0.2, actual: 0 }]);
    expect(state.blackjack!.history[1]!.estimates).toEqual([{ predicted: 0.85, actual: 1 }]);
    await world.stop();
  });

  it('德州:翻牌后状态与行动回执附胜率参考,winRate 自估写入结算与存档', async () => {
    rigTable({
      game: 'holdem',
      holdem: {
        phase: 'river',
        round: 1,
        button: 'player',
        toAct: 'ai',
        currentBet: 0,
        minRaise: 20,
        community: [card(1, 0), card(13, 0), card(12, 0), card(11, 0), card(2, 1)], // A♠ K♠ Q♠ J♠ 2♦
        ai: { cards: [card(10, 0), card(3, 2)], committed: 100, street: 0, acted: true, folded: false, allIn: false }, // 10♠ 3♣ → 皇家同花
        player: { cards: [card(9, 1), card(4, 2)], committed: 100, street: 0, acted: true, folded: false, allIn: false },
        winner: null,
        revealHole: false,
        byFold: false,
      },
    });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    const status = await tool(world, 'casino_table', { action: 'status' });
    expect(status).toContain('胜率参考(对手按未见牌里随机两张估算,平局算半胜)');
    expect(status).toContain('约 100%');
    // 非法 winRate 拒绝,不结算
    expect(await tool(world, 'holdem_act', { action: 'check', winRate: -5 })).toContain('winRate 要填 0 到 100');
    expect(await tool(world, 'casino_table', { action: 'status' })).toContain('河牌');
    // 双方本街都已行动,AI 过牌即摊牌:皇家同花赢下;自估 95%,实际 100%
    const settled = await tool(world, 'holdem_act', { action: 'check', winRate: 95 });
    expect(settled).toContain('胜率自估:本手估 95%,实际 100%');
    expect(settled).toContain('本场胜率自估:1 手,平均自估 95%,实际 100%');
    const state = (world as unknown as { state: TableState }).state;
    expect(state.holdem!.history[0]!.estimate).toEqual({ predicted: 0.95, actual: 1 });
    expect(state.holdem!.estimateStats).toEqual({ samples: 1, predictedSum: 0.95, actualSum: 1 });
    expect(state.holdem!.pendingEstimate).toBeUndefined();
    await world.stop();
  });

  it('德州:AI 弃牌时自估照记(实际 0),未填 winRate 不记', async () => {
    rigTable({
      game: 'holdem',
      holdem: {
        phase: 'river',
        round: 1,
        button: 'player',
        toAct: 'ai',
        currentBet: 0,
        minRaise: 20,
        community: [card(1, 0), card(13, 0), card(12, 0), card(11, 0), card(2, 1)],
        ai: { cards: [card(9, 2), card(4, 3)], committed: 100, street: 0, acted: false, folded: false, allIn: false },
        player: { cards: [card(9, 1), card(4, 2)], committed: 100, street: 0, acted: false, folded: false, allIn: false },
        winner: null,
        revealHole: false,
        byFold: false,
      },
    });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    const settled = await tool(world, 'holdem_act', { action: 'fold', winRate: 10 });
    expect(settled).toContain('胜率自估:本手估 10%,实际 0%');
    const state = (world as unknown as { state: TableState }).state;
    expect(state.holdem!.history[0]!.estimate).toEqual({ predicted: 0.1, actual: 0 });
    expect(loadSelfReview(dataDir()).holdem[0]).toMatchObject({ winner: 'player', by: 'fold', estimate: { predicted: 0.1, actual: 0 } });
    expect(await tool(world, 'casino_table', { action: 'status' })).toContain('近况(德州自我记录,最近 1 手):赢 0 / 平 0 / 负 1,净 -100;胜率自估 1 次,平均估 10%,实际 0%,MAE 10 个百分点,MSE 100 平方百分点;样本较少,不作强结论;分桶 0-24%=0%/1。');
    await world.stop();
  });

  it('抽鬼牌:oldmaid_draw 带 winRate 终局复盘自估并写入存档;非法值被拒', async () => {
    rigTable({
      game: 'oldmaid',
      oldmaid: {
        aiHand: [card(9, 1)],
        playerHand: [card(9, 0), card(11, 2)],
        discards: [],
        hiddenCard: card(5, 3),
        turnOwner: 'player',
        winner: null,
        score: { ai: 0, player: 0 },
        history: [],
      },
    });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    const state = (world as unknown as { state: TableState }).state;
    state.oldmaid!.turnOwner = 'ai';
    // 非法 winRate 拒绝,不抽牌不改状态
    expect(await tool(world, 'oldmaid_draw', { winRate: 150 })).toContain('winRate 要填 0 到 100');
    expect(state.oldmaid!.aiHand).toHaveLength(1);
    expect(state.oldmaid!.turnOwner).toBe('ai');
    // zeroRng:AI 抽玩家第一张 ♠9,与手中 ♥9 成对弃掉 → AI 空手赢下本局
    const receipt = await tool(world, 'oldmaid_draw', { winRate: 70 });
    expect(receipt).toContain('胜率自估:本局估 70%,实际 100%');
    expect(receipt).toContain('本场胜率自估:1 局,平均自估 70%,实际 100%');
    const om = state.oldmaid!;
    expect(om.winner).toBe('ai');
    expect(om.history[0]!.estimate).toEqual({ predicted: 0.7, actual: 1 });
    expect(om.estimateStats).toEqual({ samples: 1, predictedSum: 0.7, actualSum: 1 });
    expect(om.pendingEstimate).toBeUndefined();
    // 个人档案与跨场近况
    expect(loadSelfReview(dataDir()).oldmaid[0]).toMatchObject({ winner: 'ai', estimate: { predicted: 0.7, actual: 1 } });
    expect(await tool(world, 'casino_table', { action: 'status' })).toContain('近况(抽鬼牌自我记录,最近 1 局):赢 1 / 负 0;胜率自估 1 次,平均估 70%,实际 100%,MAE 30 个百分点,MSE 900 平方百分点;样本较少,不作强结论;分桶 50-74%=100%/1。');
    await world.stop();
  });

  it('抽鬼牌:AI 抽空对方手牌记实际 0%;未填 winRate 不产生自估记录', async () => {
    rigTable({
      game: 'oldmaid',
      oldmaid: {
        aiHand: [card(7, 0)],
        playerHand: [card(9, 0)],
        discards: [],
        hiddenCard: card(5, 3),
        turnOwner: 'player',
        winner: null,
        score: { ai: 0, player: 0 },
        history: [],
      },
    });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    const state = (world as unknown as { state: TableState }).state;
    state.oldmaid!.turnOwner = 'ai';
    const receipt = await tool(world, 'oldmaid_draw', { winRate: 30 });
    expect(receipt).toContain('胜率自估:本局估 30%,实际 0%');
    const om = state.oldmaid!;
    expect(om.winner).toBe('player');
    expect(om.history[0]!.estimate).toEqual({ predicted: 0.3, actual: 0 });
    expect(om.estimateStats).toEqual({ samples: 1, predictedSum: 0.3, actualSum: 0 });
    expect(loadSelfReview(dataDir()).oldmaid[0]).toMatchObject({ winner: 'player', estimate: { predicted: 0.3, actual: 0 } });
    await world.stop();
  });

  it('花札:hanafuda_act 可带 winRate,最近一次自估沿用至本局结算', async () => {
    const world = worldWith(() => 0.37);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'hanafuda' });
    const h = (world as unknown as { state: TableState }).state.hanafuda!;
    // 先做一次普通出牌(不成役、不结算),带 winRate 60 → 记为待结算自估
    h.phase = 'playHand';
    h.turnOwner = 'ai';
    h.pickOwner = null;
    h.aiHand = [{ rank: 2, suit: 2, id: 0 }];
    h.playerHand = [{ rank: 5, suit: 2, id: 0 }];
    h.field = [{ rank: 2, suit: 2, id: 1 }];
    h.deck = [];
    await tool(world, 'hanafuda_act', { action: 'play', index: 0, winRate: 60 });
    expect(h.pendingEstimate).toBe(0.6);
    // 改成 AI 已成赤短、轮到收手:非法 winRate 拒绝且不结算;不带 winRate 收手沿用 60%
    h.phase = 'decide';
    h.turnOwner = 'ai';
    h.round = 1;
    h.aiHand = [];
    h.playerHand = [];
    h.field = [];
    h.deck = [];
    h.aiCollect = { light: [], tane: [], tan: [{ rank: 1, suit: 3, id: 0 }, { rank: 2, suit: 3, id: 0 }, { rank: 3, suit: 3, id: 0 }], kasu: [] };
    h.playerCollect = { light: [], tane: [], tan: [], kasu: [] };
    h.aiScore = 5;
    h.playerScore = 0;
    h.turnStartScore = 0;
    h.aiKoikoi = false;
    h.playerKoikoi = false;
    h.newYaku = ['赤短 5文'];
    expect(await tool(world, 'hanafuda_act', { action: 'stop', winRate: 150 })).toContain('winRate 要填 0 到 100');
    expect(h.winner).toBeNull();
    const text = await tool(world, 'hanafuda_act', { action: 'stop' });
    expect(text).toContain('胜率自估:本局估 60%,实际 100%');
    expect(text).toContain('本场胜率自估:1 局,平均自估 60%,实际 100%');
    expect(h.history[0]).toMatchObject({ winner: 'ai', aiScore: 5, estimate: { predicted: 0.6, actual: 1 } });
    expect(h.estimateStats).toEqual({ samples: 1, predictedSum: 0.6, actualSum: 1 });
    expect(h.pendingEstimate).toBeUndefined();
    expect(loadSelfReview(dataDir()).hanafuda[0]).toMatchObject({ round: 1, winner: 'ai', aiScore: 5, playerScore: 0, estimate: { predicted: 0.6, actual: 1 } });
    expect(await tool(world, 'casino_table', { action: 'status' })).toContain('近况(花札自我记录,最近 1 局):赢 1 / 平 0 / 负 0;胜率自估 1 次,平均估 60%,实际 100%,MAE 40 个百分点,MSE 1600 平方百分点;样本较少,不作强结论;分桶 50-74%=100%/1。');
    await world.stop();
  });

  it('道具版:casino_itemb 可带 winRate,结算复盘自估并累计;非法值被拒', async () => {
    const world = worldWith(zeroRng);
    const host = new FakeHost();
    await world.start(host);
    try {
      await act(world, 'newgame', { game: 'itemb' });
      const state = (world as unknown as { state: TableState }).state;
      // zeroRng 开局 AI 坐庄;改成主人坐庄、AI 做闲家,主人弃牌后 AI 赢下本局。
      state.itemBlackjack!.banker = 'player';
      await act(world, 'ib-decide', { choice: 'fold' });
      // 非法 winRate 拒绝:不提交决策、不结算
      expect(await tool(world, 'casino_itemb', { action: 'decide', choice: 'stand', winRate: 120 })).toContain('winRate 要填 0 到 100');
      expect(state.itemBlackjack!.lastResult).toBeNull();
      await tool(world, 'casino_itemb', { action: 'decide', choice: 'stand', winRate: 65 });
      const ib = state.itemBlackjack!;
      const resultEvent = host.events.filter((event) => event.type === 'itemb.result').at(-1)!;
      expect(resultEvent.text).toContain('胜率自估:本局估 65%,实际 100%');
      expect(resultEvent.text).toContain('本场胜率自估:1 局,平均自估 65%,实际 100%');
      expect(ib.lastResult!.winner).toBe('ai');
      expect(ib.history[0]!.estimate).toEqual({ predicted: 0.65, actual: 1 });
      expect(ib.estimateStats).toEqual({ samples: 1, predictedSum: 0.65, actualSum: 1 });
      expect(ib.pendingEstimate).toBeUndefined();
      expect(loadSelfReview(dataDir()).itemb[0]).toMatchObject({ round: 1, winner: 'ai', estimate: { predicted: 0.65, actual: 1 } });
      expect(await tool(world, 'casino_table', { action: 'status' })).toContain('近况(21点道具版自我记录,最近 1 局):赢 1 / 滚存 0 / 负 0;胜率自估 1 次,平均估 65%,实际 100%,MAE 35 个百分点,MSE 1225 平方百分点;样本较少,不作强结论;分桶 50-74%=100%/1。');
    } finally {
      await world.stop();
    }
  });

  it('自我记录:21 点结算写入跨场档案,近况显示在状态与回合事件,归档保留本场统计', async () => {
    rigTable({ shoe: [card(10, 0), card(6, 1), card(10, 2), card(7, 3), card(10, 4), card(10, 1), card(6, 2), card(10, 3), card(7, 0)] });
    const host = new FakeHost();
    const world = worldWith(zeroRng);
    await world.start(host);
    await act(world, 'newgame', { game: 'blackjack', dealer: 'player' });
    // 还没有任何记录时不显示近况
    expect(await tool(world, 'casino_table', { action: 'status' })).not.toContain('自我记录');
    await tool(world, 'casino_player', { action: 'bet', amount: 50 });
    const settled = await tool(world, 'casino_player', { action: 'hit', winRate: 35 });
    expect(settled).toContain('本手基本策略一致:0/1');
    // 档案:只有 AI 当闲家、有决策的手才记;偏离与自估保持原样
    const archive = loadSelfReview(dataDir());
    expect(archive.blackjack).toHaveLength(1);
    expect(archive.blackjack[0]).toMatchObject({ delta: -50, decisions: 1, matched: 0 });
    expect(archive.blackjack[0]!.deviations).toEqual([{ kind: 'hard', total: 16, up: 10, action: 'hit', base: 'surrender', code: 'R' }]);
    expect(archive.blackjack[0]!.estimates).toEqual([{ predicted: 0.35, actual: 0 }]);
    // status 附跨场近况
    const status = await tool(world, 'casino_table', { action: 'status' });
    expect(status).toContain('近况(21点自我记录,最近 1 手):基本策略一致 0/1;最常偏离 硬 16 对 10 选要牌(表 投降,R)×1;胜率自估 1 次,平均估 35%,实际 0%,MAE 35 个百分点,MSE 1225 平方百分点;样本较少,不作强结论;分桶 25-49%=0%/1。');
    // 离开后再开新局:场次归档保留本场统计
    await act(world, 'leave');
    const fresh = await act(world, 'newgame', { game: 'blackjack', dealer: 'player' });
    const matches = (fresh as unknown as { matches: Array<{ review?: unknown }> }).matches;
    expect(matches[0]!.review).toEqual({
      strategy: { decisions: 1, matched: 0 },
      estimate: { samples: 1, predictedSum: 0.35, actualSum: 0 },
    });
    // 新一场的投注回合事件带跨场近况
    const lastTurn = host.events.filter((event) => event.type === 'casino.turn').at(-1)!;
    expect(lastTurn.text).toContain('近况(21点自我记录,最近 1 手)');
    // 同一 dataDir 的新实例仍能读到档案
    await world.stop();
    const world2 = worldWith(zeroRng);
    await world2.start(new FakeHost());
    expect(await tool(world2, 'casino_table', { action: 'status' })).toContain('近况(21点自我记录,最近 1 手)');
    await world2.stop();
  });

  it('21 点:自然黑杰克立即 1.5 倍结算', async () => {
    rigTable({ shoe: [card(1, 0), card(13, 1), card(5, 2), card(9, 3)] });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'blackjack', dealer: 'ai' });
    const snap = await act(world, 'bet', { amount: 50 });
    expect(snap.phase).toBe('betting');
    expect(snap.player.chips).toBe(1075);
    expect(snap.ai.chips).toBe(925);
    await world.stop();
  });

  it('筹码按游戏分开:各局独立计,重新开始回初始筹码,归档记录该局筹码', async () => {
    // 21 点先打赢一手:玩家 A♠+K♥ 自然黑杰克,庄 5♦9♣,+75。
    rigTable({ shoe: [card(1, 0), card(13, 1), card(5, 2), card(9, 3)] });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'blackjack', dealer: 'ai' });
    const bjSnap = await act(world, 'bet', { amount: 50 });
    expect(bjSnap.player.chips).toBe(1075);
    await act(world, 'leave'); // 21 点挂起,筹码 1075 存进它的槽位
    // 开德州:全新一局,以初始筹码起算,不受 21 点影响。
    const heSnap = await act(world, 'newgame', { game: 'holdem' });
    expect(heSnap.player.chips).toBe(1000);
    expect(heSnap.ai.chips).toBe(1000);
    const chips = (heSnap as unknown as { gameChips: { blackjack?: { player: number } } }).gameChips;
    expect(chips.blackjack!.player).toBe(1075); // 大厅卡片能看到 21 点挂起局的筹码
    await act(world, 'leave'); // 德州空局挂起
    // 续 21 点:筹码原样回来。
    const resumeSnap = await act(world, 'resume', { game: 'blackjack' });
    expect(resumeSnap.player.chips).toBe(1075);
    await act(world, 'leave');
    // 重新开始 21 点:作废归档(记录的是该局自己的筹码),新局回初始筹码。
    const freshSnap = await act(world, 'newgame', { game: 'blackjack', dealer: 'ai' });
    expect(freshSnap.player.chips).toBe(1000);
    const matches = (freshSnap as unknown as { matches: Array<{ playerChips: number; winner: string }> }).matches;
    expect(matches[0]!.playerChips).toBe(1075);
    expect(matches[0]!.winner).toBe('player');
    await world.stop();
  });

  it('抽鬼牌:终局「再来一局」保留胜场与局历史,未打完时拒绝', async () => {
    // 预写一局已打完的抽鬼牌:AI 赢,胜场 1/2,已有 1 条局历史;再配可预测牌靴,重开不会秒终局。
    rigTable({
      game: 'oldmaid',
      shoe: oldmaidShoe(),
      oldmaid: {
        winner: 'ai',
        score: { ai: 1, player: 2 },
        history: [{ at: '2026-11-24T12:00:00+08:00', draws: 9, discardPairs: 6, hidden: '♠7', winner: 'player' }],
      },
    });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    // 打完的局可以再来一局:胜场与历史延续,牌局重开。
    const snap = await act(world, 'again');
        expect(snap.game).toBe('oldmaid');
    const om = snap as unknown as { winner: string | null; score: { ai: number; player: number }; oldmaidPlays: number };
    expect(om.winner).toBeNull();
    expect(om.score).toEqual({ ai: 1, player: 2 });
    expect(om.oldmaidPlays).toBe(1);
    // 重开的局还没打完:再次「再来一局」被拒。
    await expect(act(world, 'again')).rejects.toThrow('还没打完');
    await world.stop();
  });

  it('21 点:下注校验与加倍校验仍然生效', async () => {
    rigTable({});
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'blackjack', dealer: 'ai' });
    // 新开局以初始筹码起算(筹码按游戏分开);这里把本局座位改成 15 来校验上下限。
    ((world as unknown as { state: TableState }).state).player.chips = 15;
    await expect(act(world, 'bet', { amount: 500 })).rejects.toThrow('单手上限 200');
    await expect(act(world, 'bet', { amount: 30 })).rejects.toThrow('余额 15,押不起 30');
    await act(world, 'bet', { amount: 10 });
    await expect(act(world, 'double')).rejects.toThrow('你的余额 15');
    await world.stop();
  });

  it('21 点:救济与破产次数照旧', async () => {
    rigTable({ playerChips: 5 });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    const snap = await act(world, 'relief');
    expect(snap.player.chips).toBe(1000);
    await world.stop();
  });

  it('21 点:存档跨实例延续(状态分层在 blackjack 子对象)', async () => {
    rigTable({ shoe: [card(2, 0), card(3, 0), card(4, 0), card(5, 0)] });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'blackjack', dealer: 'ai' });
    await act(world, 'bet', { amount: 50 });
    await world.stop();
    const second = worldWith(zeroRng);
    await second.start(new FakeHost());
    const snap = (await second.webUi().invoke!('table', 'state', [])) as Snap;
    expect(snap.game).toBe('blackjack');
    expect(snap.phase).toBe('playerActing');
    expect(snap.hands![0]!.total).toBe(5);
    await second.stop();
  });

  it('旧版存档迁移:0.5.x 平面结构 → 保留筹码战绩,清桌回空', () => {
    const dir = dataDir();
    mkdirSync(dir, { recursive: true });
    // 0.5.2 的平面结构:没有 blackjack / oldmaid 子对象键
    const legacy = {
      version: 7,
      game: 'blackjack',
      phase: 'betting',
      aiRole: 'dealer',
      round: 3,
      bet: 0,
      hands: [],
      dealerCards: [],
      holeRevealed: false,
      shoe: [card(5, 0)],
      drawn: 2,
      ai: newSeat(1000),
      player: newSeat(900),
    };
    writeFileSync(join(dir, 'casino-table.json'), JSON.stringify(legacy), 'utf8');
    const loaded = loadTable(dir)!;
    expect(loaded).not.toBeNull();
    expect(loaded.game).toBeNull();
    expect(loaded.blackjack).toBeNull();
    expect(loaded.oldmaid).toBeNull();
    expect(loaded.ai.chips).toBe(1000);
    expect(loaded.player.chips).toBe(900);
    expect(loaded.shoe).toEqual([card(5, 0)]);
  });

  it('新版存档(blackjack/oldmaid 键存在)原样加载,空桌的 null 子对象不触发迁移', () => {
    rigTable({ game: 'blackjack' });
    const loaded = loadTable(dataDir())!;
    expect(loaded.game).toBe('blackjack');
    expect(loaded.blackjack!.phase).toBe('betting');
    expect(loaded.blackjack!.round).toBe(1);
  });

  // ── 抽鬼牌 ──

  /** 52 张已知顺序:♠ 块、♥ 块、♦ 块、♣ 块(♣A 挪到最前)。
   *  rng=0 → 藏 shoe[0]=♣A;剩 51 张轮流发(玩家偶数位、AI 奇数位)。
   *  推导:玩家开局弃 ♠+♦ 的 7 对后剩 12 张(♥2..♥Q、♣3..♣K,无对);
   *        AI 开局弃 ♠+♦ 的 6 对后剩 13 张(♥A..♥K 奇数、♣2..♣Q,无对);
   *        鬼牌 = ♣A 的同伴:♠A/♦A 已在开局弃掉,♥A 落在 AI 手里 = 唯一落单鬼牌。 */
  function oldmaidShoe(): Card[] {
    const shoe: Card[] = [card(1, 3)];
    for (let suit = 0; suit <= 2; suit++) {
      for (let rank = 1; rank <= 13; rank++) shoe.push(card(rank, suit));
    }
    for (let rank = 2; rank <= 13; rank++) shoe.push(card(rank, 3));
    return shoe;
  }

  it('抽鬼牌:开局藏一张、发完 51 张,双方弃初始对,玩家先抽', async () => {
    rigTable({ shoe: oldmaidShoe() });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    const snap = await act(world, 'newgame', { game: 'oldmaid' });
    expect(snap.game).toBe('oldmaid');
    expect(snap.playerHandCount).toBe(12);
    expect(snap.aiHandCount).toBe(13);
    expect(snap.discardPairs).toBe(13);
    expect(snap.turnOwner).toBe('player');
    expect(snap.oldmaid).toBeUndefined(); // 进行中不下发 oldmaid 子对象,更不泄藏牌
    await world.stop();
  });

  it('抽鬼牌:玩家按 index 指定位置抽牌,成对即弃', async () => {
    rigTable({ shoe: oldmaidShoe() });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'oldmaid' });
    // AI 手牌弃对重组后为 [♣2,♣4,♣6,♣8,♣10,♣Q,♥A,♥3,♥5,♥7,♥9,♥J,♥K],index 5 = ♣Q;
    // 玩家手里有 ♥Q,抽到即成对弃掉
    const snap = await act(world, 'draw', { index: 5 });
    expect(snap.playerHandCount).toBe(11); // 12 + 1 - 2
    expect(snap.aiHandCount).toBe(12);
    expect(snap.discardPairs).toBe(14);
    expect(snap.turnOwner).toBe('ai');
    await world.stop();
  });

  it('抽鬼牌:index 越界会被拒绝', async () => {
    rigTable({ shoe: oldmaidShoe() });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'oldmaid' });
    await expect(act(world, 'draw', { index: 99 })).rejects.toThrow('index 要在 0 到 12 之间');
    await expect(act(world, 'draw', { index: -1 })).rejects.toThrow('index 要在 0 到 12 之间');
    await world.stop();
  });

  it('抽鬼牌:AI 抽牌经工具,双方抽到同点即成对弃,轮回玩家', async () => {
    rigTable({ shoe: oldmaidShoe() });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'oldmaid' });
    // 玩家 index 0 抽走 ♣2,与手里 ♥2 成对弃掉
    await act(world, 'draw', { index: 0 });
    const receipt = await tool(world, 'oldmaid_draw', {});
    expect(receipt.length).toBeGreaterThan(0);
    const snap = await omState(world);
    // rng=0:AI 抽玩家手里第一张 ♥4(弃对重组后玩家首张);AI 手里有 ♣4,抽到即成对弃掉
    expect(snap.playerHandCount).toBe(10); // 12 +♣2 -♥2♣2对 -♥4 被抽走
    expect(snap.aiHandCount).toBe(11); // 13 -♣2 +♥4 -♣4♥4对
    expect(snap.discardPairs).toBe(15); // 13 初始 + ♥2/♣2 + ♥4/♣4
    expect(snap.turnOwner).toBe('player');
    await world.stop();
  });

  it('抽鬼牌:状态逐点列出公开弃牌堆(供推理鬼牌),不暴露对方暗手', async () => {
    rigTable({
      game: 'oldmaid',
      oldmaid: {
        aiHand: [card(7, 0)],
        // 玩家暗手含 9 / J;turnOwner=player 避免挂载即代打终局。
        playerHand: [card(9, 0), card(11, 1)],
        discards: [[card(2, 0), card(2, 1)], [card(5, 2), card(5, 3)]],
        turnOwner: 'player',
        hiddenCard: card(9, 1),
      },
    });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    const status = await tool(world, 'casino_table', { action: 'status' });
    // 弃牌堆公开:点数计数让 AI 能排除已现点数,收敛鬼牌嫌疑。
    expect(status).toContain('已弃对子:2 对(按点数:2×2 2×5)');
    // 对方暗手只给张数:其独有点数(9 / J)不得出现在摘要里,藏牌也不点名。
    expect(status).not.toContain('×9');
    expect(status).not.toContain('×J');
    expect(status).not.toContain('♥9');
    await world.stop();
  });

  it('抽鬼牌:终局判定——先空手的赢,藏牌亮出,输家手里剩同点鬼牌', async () => {
    // 手工摆残局:玩家 ♠5+♠K,AI ♥K,藏牌 ♥5;玩家抽走 ♥K 与 ♠K 成对弃,玩家恰剩 ♠5(鬼牌),AI 空手赢。
    rigTable({
      game: 'oldmaid',
      oldmaid: { aiHand: [card(13, 1)], playerHand: [card(5, 0), card(13, 0)], turnOwner: 'player', hiddenCard: card(5, 1) },
    });
    const world = worldWith(zeroRng);
    const host = new FakeHost();
    await world.start(host);
    const snap = await act(world, 'draw');
    // 终局不退场:桌面保持活动,终局字段在顶层。
    expect(snap.game).toBe('oldmaid');
    expect(snap.winner).toBe('ai');
    expect(snap.score).toEqual({ ai: 1, player: 0 });
    expect(snap.hiddenCard).toBe('♥5');
    const result = host.events.find((e) => e.type === 'oldmaid.result');
    expect(result!.text).toContain('藏起来的牌是 ♥5');
    expect(result!.text).toContain('♠5');
    await world.stop();
  });

  it('抽鬼牌:局结束留在桌面——可再来一局(胜场延续)或回大厅重开(胜场清零)', async () => {
    rigTable({
      game: 'oldmaid',
      oldmaid: { aiHand: [card(13, 1)], playerHand: [card(5, 0), card(13, 0)], turnOwner: 'player', hiddenCard: card(5, 1) },
      shoe: oldmaidShoe(), // 新局走 rig 牌靴:zeroRng 的"洗牌"是循环移位,空靴会发出全员成对的退化局面
    });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    let snap = await act(world, 'draw');
    expect(snap.winner).toBe('ai');
    // 当场再来一局:胜场延续。
    snap = await act(world, 'again');
    expect(snap.game).toBe('oldmaid');
    expect(snap.winner).toBeNull();
    expect(snap.score).toEqual({ ai: 1, player: 0 });
    await world.stop();
    // 另一条路:回大厅再开 = 全新一局,胜场清零。
    rigTable({
      game: 'oldmaid',
      oldmaid: { aiHand: [card(13, 1)], playerHand: [card(5, 0), card(13, 0)], turnOwner: 'player', hiddenCard: card(5, 1) },
      shoe: oldmaidShoe(),
    });
    const world2 = worldWith(zeroRng);
    await world2.start(new FakeHost());
    await act(world2, 'draw');
    await act(world2, 'leave');
    snap = await act(world2, 'newgame', { game: 'oldmaid' });
    expect(snap.game).toBe('oldmaid');
    expect(snap.score).toEqual({ ai: 0, player: 0 });
    await world2.stop();
  });

  // ── 通用 ──

  it('称呼与桌宠配置对齐:desktop-pet.user 设为主人时,事件与回执用主人', async () => {
    const deploymentDir = join(scratchDir, 'deployment');
    mkdirSync(deploymentDir, { recursive: true });
    writeFileSync(join(deploymentDir, 'config.json'), JSON.stringify({ language: 'zh', worlds: { 'desktop-pet': { user: '主人' } } }), 'utf8');
    const world = worldWith(zeroRng);
    const host = new FakeHost();
    await world.start(host);
    await act(world, 'newgame', { game: 'blackjack', dealer: 'ai' });
    await act(world, 'bet', { amount: 50 });
    const actionText = (host.events.filter((e) => e.type === 'casino.action'))[0]!.text;
    expect(actionText).toContain('主人下注 50');
    await world.stop();
  });

  it('部署语言 en:回执与状态走英文表', async () => {
    const deploymentDir = join(scratchDir, 'deployment');
    mkdirSync(deploymentDir, { recursive: true });
    writeFileSync(join(deploymentDir, 'config.json'), JSON.stringify({ language: 'en' }), 'utf8');
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    const status = await tool(world, 'casino_bank', { action: 'status' });
    expect(status).toContain('Your balance: 1000');
    // 21 点规则书里的策略表也走英文表。
    const rules = await tool(world, 'casino_table', { action: 'rules', game: 'blackjack' });
    expect(rules).toContain('dealer stands on soft 17');
    expect(rules).toContain('hard 5-7 HHHHHHHHHH');
    expect(rules).toContain('pair A PPPPPPPPPP');
    await world.stop();
  });

  it('21 点:AI 当闲家第一次被叫到下注时,顺带提一句基本策略表在规则书里;之后不再提', async () => {
    const world = worldWith(zeroRng);
    const host = new FakeHost();
    await world.start(host);
    await act(world, 'newgame', { game: 'blackjack', dealer: 'player' });
    const mentions = () => host.events.filter((e) => e.type === 'casino.turn' && e.text.includes('基本策略表'));
    expect(mentions()).toHaveLength(1);
    expect(mentions()[0]!.text).toContain("casino_table 的 rules 动作(game:\"blackjack\")");
    // 回到大厅再重开一局、又轮到 AI 下注:提示不重复。
    await act(world, 'leave');
    await act(world, 'newgame', { game: 'blackjack', dealer: 'player' });
    expect(host.events.filter((e) => e.type === 'casino.turn')).toHaveLength(2);
    expect(mentions()).toHaveLength(1);
    // AI 坐庄的那一局轮不到 AI 下注,本来就没有这条事件。
    await act(world, 'leave');
    await act(world, 'newgame', { game: 'blackjack', dealer: 'ai' });
    expect(host.events.filter((e) => e.type === 'casino.turn')).toHaveLength(2);
    await world.stop();
  });

  it('救济:玩家破产经面板领取,记破产次数', async () => {
    rigTable({ playerChips: 5 });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    const snap = await act(world, 'relief');
    expect(snap.player.chips).toBe(1000);
    await world.stop();
  });

  it('返回大厅:21 点进行中退出改为挂起,筹码无损,再开时归档', async () => {
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'blackjack', dealer: 'ai' });
    await act(world, 'bet', { amount: 50 });
    const snap = await act(world, 'leave');
    expect(snap.game).toBeNull();
    expect(snap.player.chips).toBe(1000); // 下注不动筹码,挂起无损
    expect(snap.ai.chips).toBe(1000);
    // 挂起的对局保留:快照标记 pausedGames,面板据此弹「继续/重新开始」。
    expect(snap.pausedGames).toContain('blackjack');
    // 直接再开(重新开始路径):先归档上一局。
    const snap2 = await act(world, 'newgame', { game: 'blackjack', dealer: 'ai' });
    expect(snap2.game).toBe('blackjack');
    expect((snap2 as unknown as { matches: unknown[] }).matches.length).toBe(1);
    expect((snap2 as unknown as { pausedGames: string[] }).pausedGames).not.toContain('blackjack');
    await world.stop();
  });

  it('继续上一局:leave 后 resume 恢复到离开时的状态', async () => {
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'blackjack', dealer: 'ai' });
    await act(world, 'bet', { amount: 50 });
    await act(world, 'leave');
    const snap = await act(world, 'resume', { game: 'blackjack' });
    expect(snap.game).toBe('blackjack');
    expect(snap.phase).toBe('playerActing');
    expect((snap as unknown as { hands: Array<{ bet: number }> }).hands[0]!.bet).toBe(50);
    // 无挂起的游戏不能 resume。
    await act(world, 'leave');
    await expect(act(world, 'resume', { game: 'holdem' })).rejects.toThrow();
    await world.stop();
  });

  it('互不干涉:换开别的游戏不触动挂起的对局', async () => {
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'blackjack', dealer: 'ai' });
    await act(world, 'bet', { amount: 50 });
    await act(world, 'leave'); // 21 点挂起
    // 开德州(不同游戏):不弹提示、不归档 21 点。
    const snap = await act(world, 'newgame', { game: 'holdem' });
    expect(snap.game).toBe('holdem');
    expect(snap.pausedGames).toContain('blackjack');
    expect((snap as unknown as { matches: unknown[] }).matches.length).toBe(0);
    await world.stop();
  });

  it('返回大厅:抽鬼牌进行中退出,可再开新局', async () => {
    rigTable({ shoe: oldmaidShoe() });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'oldmaid' });
    const snap = await act(world, 'leave');
    expect(snap.game).toBeNull();
    await world.stop();
    // zeroRng 的洗牌是循环移位:重开前重 rig 并用新 world 读盘,才不退化成秒结束。
    rigTable({ shoe: oldmaidShoe() });
    const world2 = worldWith(zeroRng);
    await world2.start(new FakeHost());
    const snap2 = await act(world2, 'newgame', { game: 'oldmaid' });
    expect(snap2.game).toBe('oldmaid');
    await world2.stop();
  });

  it('返回大厅:庄家自动打牌期间拒绝退出,空桌退出幂等', async () => {
    // 不经 start(恢复流程会把 dealerActing 打完):直接注入庄家自动打牌中的状态。
    const world = worldWith(zeroRng);
    (world as unknown as { state: TableState }).state = {
      version: 1,
      game: 'blackjack',
      blackjack: {
        phase: 'playerActing', aiRole: 'player', round: 1, bet: 50, insurance: 0, insuranceOutcome: 'none',
        hands: [{ cards: [card(10, 0), card(9, 0)], bet: 50, doubled: false, stood: false, fromSplit: false, outcome: null }],
        activeHand: 0, dealerCards: [card(6, 1), card(7, 1)], holeRevealed: false, dealerActing: true, history: [],
      },
      oldmaid: null,
      holdem: null,
      hanafuda: null,
      itemBlackjack: null,
      ai: newSeat(1000),
      player: newSeat(1000),
      shoe: [],
      drawn: 0,
      gameSeats: {},
      seatsOwner: null,
    };
    await expect(act(world, 'leave')).rejects.toThrow();

    const world2 = worldWith(zeroRng);
    await world2.start(new FakeHost());
    const snap = await act(world2, 'leave');
    expect(snap.game).toBeNull();
    await world2.stop();
  });

  // ── 德州扑克 ──

  it('德州:状态与轮到你的事件都写明成牌/听牌,事件自带底牌与公共牌', async () => {
    rigTable({});
    const world = worldWith(zeroRng);
    const host = new FakeHost();
    await world.start(host);
    try {
      await act(world, 'newgame', { game: 'holdem' });
      await act(world, 'deal');
      const h = (world as unknown as { state: { holdem: HoldemState } | null }).state!.holdem;
      // 翻牌前:只报底牌性质。
      h.ai.cards = [card(1, 0), card(13, 1)];
      expect(await tool(world, 'casino_table', { action: 'status' })).toContain('翻牌前:杂色底牌。');
      // 翻牌:一对 A,外加四张红心的同花听牌。
      h.community = [card(1, 1), card(9, 1), card(4, 1)];
      const status = await tool(world, 'casino_table', { action: 'status' });
      expect(status).toContain('你现在的成牌:一对 A');
      expect(status).toContain('同花听牌:再来一张同花色就成同花(还有约 9 张能成)。');
      // 轮到 AI:事件直接带底牌、公共牌与成牌。
      h.toAct = 'ai';
      (world as unknown as { notifyHoldemTurn(): void }).notifyHoldemTurn();
      const turn = host.events.filter((event) => event.type === 'holdem.turn').at(-1)!;
      expect(turn.text).toContain('你的底牌:');
      expect(turn.text).toContain('公共牌:');
      expect(turn.text).toContain('你现在的成牌:一对 A');
      expect(turn.text).not.toContain('先用 casino_table');
    } finally {
      await world.stop();
    }
  });

  it('德州:开新局等发牌;发手后自动下盲注,庄位先行动,快照不下发 AI 底牌', async () => {
    rigTable({});
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    const lobby = await act(world, 'newgame', { game: 'holdem' });
    expect(lobby.game).toBe('holdem');
    expect(lobby.phase).toBe('idle');
    expect(lobby.round).toBe(0);
    const snap = await act(world, 'deal');
    expect(snap.phase).toBe('preflop');
    expect(snap.round).toBe(1);
    // 第一手庄位在玩家:玩家小盲 5,AI 大盲 10;庄位先行动。
    expect(snap.button).toBe('player');
    expect(snap.toAct).toBe('player');
    expect(snap.pot).toBe(15);
    expect(snap.currentBet).toBe(10);
    expect(snap.playerCommitted).toBe(5);
    expect(snap.aiCommitted).toBe(10);
    expect(snap.community).toEqual([]);
    // 不泄底:AI 底牌只有张数,没有牌面。
    expect(snap.aiHoleCount).toBe(2);
    expect(snap.aiCards).toBeNull();
    expect(snap.playerCards!.length).toBe(2);
    await world.stop();
  });

  it('德州:翻牌前弃牌,对手收下底池(settle 一次性划账),庄位轮换', async () => {
    rigTable({});
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'holdem' });
    await act(world, 'deal');
    const snap = await act(world, 'fold');
    expect(snap.winner).toBe('ai');
    expect(snap.byFold).toBe(true);
    expect(snap.revealHole).toBe(false);
    // 玩家弃掉小盲 5:AI 净 +5,玩家净 -5。
    expect(snap.ai.chips).toBe(1005);
    expect(snap.player.chips).toBe(995);
    // 下一手庄位轮到 AI。
    expect(snap.button).toBe('ai');
    expect(snap.phase).toBe('idle');
    await world.stop();
  });

  it('德州:preflop check 非法(有注要跟);加注超过单街封顶被拒', async () => {
    rigTable({});
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'holdem' });
    await act(world, 'deal');
    await expect(act(world, 'check')).rejects.toThrow();
    await expect(act(world, 'raise', { amount: 300 })).rejects.toThrow();
    await expect(act(world, 'bet', { amount: 5 })).rejects.toThrow(); // bet 只在没人下注的街
    const still = await omState(world);
    expect(still.toAct).toBe('player');
    expect(still.pot).toBe(15);
    await world.stop();
  });

  it('德州:限注跟注打满四街,摊牌亮牌比牌,赢家收池', async () => {
    // 牌靴(庄位=玩家,发牌序:玩家/AI/玩家/AI → 翻 3 → 转 → 河):
    // 玩家 ♠A ♠K,AI ♥J ♥Q;公共牌 ♠2 ♠3 ♠4 ♠5 ♥9 → 玩家 A 高同花,玩家赢。
    // 预写路径要求整副 52 张:把用到的 9 张排前面,其余牌补在后面。
    const used: Card[] = [
      card(1, 0), card(11, 1), card(13, 0), card(12, 1),
      card(2, 0), card(3, 0), card(4, 0), card(5, 0), card(9, 1),
    ];
    const rest: Card[] = [];
    for (let suit = 0; suit < 4; suit++) {
      for (let rank = 1; rank <= 13; rank++) {
        if (!used.some((c) => c.rank === rank && c.suit === suit)) rest.push(card(rank, suit));
      }
    }
    rigTable({ game: 'holdem', shoe: [...used, ...rest] });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    let snap = await act(world, 'deal');
    expect(snap.toAct).toBe('player');
    // 翻牌前:玩家跟注补齐 10,AI 有选择权过牌。
    snap = await act(world, 'call');
    expect(snap.toAct).toBe('ai');
    expect(snap.community).toEqual([]);
    // AI 过牌 → 翻牌(3 张)→ AI(非庄位)先行动。
    const aiCheck1 = await tool(world, 'holdem_act', { action: 'check' });
    expect(aiCheck1).toBeTruthy();
    snap = await omState(world);
    expect(snap.phase).toBe('flop');
    expect(snap.community!.length).toBe(3);
    expect(snap.toAct).toBe('ai');
    // AI 下注 20,玩家跟注,AI 过牌 → 转牌;双方过牌 → 河牌;双方过牌 → 摊牌。
    await tool(world, 'holdem_act', { action: 'bet', amount: 20 });
    snap = await omState(world);
    expect(snap.toAct).toBe('player');
    expect(snap.currentBet).toBe(20);
    snap = await act(world, 'call');
    expect(snap.toAct).toBe('ai');
    expect(snap.phase).toBe('turn');
    await tool(world, 'holdem_act', { action: 'check' });
    snap = await act(world, 'check');
    expect(snap.phase).toBe('river');
    expect(snap.community!.length).toBe(5);
    await tool(world, 'holdem_act', { action: 'check' });
    snap = await act(world, 'check');
    expect(snap.winner).toBe('player');
    expect(snap.revealHole).toBe(true);
    expect(snap.aiCards!.length).toBe(2);
    // 底池 60(双方各投 30):玩家 +30,AI -30。
    expect(snap.player.chips).toBe(1030);
    expect(snap.ai.chips).toBe(970);
    expect(snap.lastHoldem!.by).toBe('showdown');
    expect(snap.lastHoldem!.pot).toBe(60);
    await world.stop();
  });

  it('德州:旧存档缺少行动线与对手统计时仍可读取并继续行动', async () => {
    rigTable({ game: 'holdem' });
    const file = join(dataDir(), 'casino-table.json');
    const legacy = JSON.parse(readFileSync(file, 'utf8')) as TableState;
    delete legacy.holdem!.actionLog;
    delete legacy.holdem!.opponentResponseStats;
    writeFileSync(file, JSON.stringify(legacy), 'utf8');

    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    try {
      const status = await tool(world, 'casino_table', { action: 'status' });
      expect(status).not.toContain('本手公开行动线');
      expect(status).not.toContain('本场对手面对下注的反应');
      const state = (world as unknown as { state: TableState }).state;
      state.holdem!.phase = 'preflop';
      state.holdem!.round = 1;
      state.holdem!.toAct = 'player';
      state.holdem!.currentBet = 10;
      state.holdem!.ai.street = 10;
      state.holdem!.player.street = 5;
      await act(world, 'call');
      expect(state.holdem!.actionLog).toEqual([{ phase: 'preflop', actor: 'player', action: 'call', amount: 5 }]);
      expect(state.holdem!.opponentResponseStats).toBeUndefined();
    } finally {
      await world.stop();
    }
  });

  it('德州:公开行动线逐街留存,面对下注弃牌统计只计合法决策且旧档可缺省', async () => {
    rigTable({});
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'holdem' });
    await act(world, 'deal');
    const before = (world as unknown as { state: TableState }).state.holdem!;
    expect(before.actionLog).toHaveLength(2); // 两笔盲注
    // 错误的过牌不能进流水，也不能计入面对下注样本。
    await expect(act(world, 'check')).rejects.toThrow();
    expect(before.actionLog).toHaveLength(2);
    expect(before.opponentResponseStats).toEqual({ facedBet: 0, folded: 0, continued: 0 });
    await act(world, 'call');
    await tool(world, 'holdem_act', { action: 'raise', amount: 20 });
    await act(world, 'fold');
    const state = (world as unknown as { state: TableState }).state;
    expect(state.holdem!.history[0]!.actionLog).toEqual([
      { phase: 'preflop', actor: 'player', action: 'blind', amount: 5 },
      { phase: 'preflop', actor: 'ai', action: 'blind', amount: 10 },
      { phase: 'preflop', actor: 'player', action: 'call', amount: 5 },
      { phase: 'preflop', actor: 'ai', action: 'raise', amount: 10, raiseTo: 20 },
      { phase: 'preflop', actor: 'player', action: 'fold' },
    ]);
    expect(state.holdem!.opponentResponseStats).toEqual({ facedBet: 1, folded: 1, continued: 0 });
    const status = await tool(world, 'casino_table', { action: 'status' });
    expect(status).toContain('本场对手面对下注的反应:弃牌 1/1,继续 0/1');
    expect(status).toContain('伙伴底牌 2 张(背面)'); // 弃牌后仍按原规则遮住对手底牌
    await world.stop();
  });

  it('德州:AI 回合工具弃牌,玩家收池;回执非空', async () => {
    rigTable({});
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'holdem' });
    await act(world, 'deal');
    await act(world, 'fold'); // 玩家弃 → AI 赢;庄位轮到 AI。
    const snap = await act(world, 'deal');
    expect(snap.button).toBe('ai');
    expect(snap.toAct).toBe('ai');
    // 还没轮到 AI 之外的人:玩家动作被拒。
    await expect(act(world, 'check')).rejects.toThrow();
    const receipt = await tool(world, 'holdem_act', { action: 'fold' });
    expect(receipt.length).toBeGreaterThan(0);
    const done = await omState(world);
    expect(done.winner).toBe('player');
    // AI 是小盲弃 5,玩家净 +5:回到 1000/1000。
    expect(done.ai.chips).toBe(1000);
    expect(done.player.chips).toBe(1000);
    await world.stop();
  });

  it('德州:双方短筹码盲注全押,公共牌最大牌双方同牌,平分底池(未跟注部分留在原主)', async () => {
    // 牌靴:发牌序(庄位=玩家=小盲):玩家 ♦4 ♣5,AI ♥2 ♦3;公共牌 ♠A ♥K ♦Q ♣J ♥10。
    // 双方都只能用公共牌的 A-K-Q-J-10 顺子 → 平分。玩家小盲全押 5,AI 大盲全押 8:
    // AI 多出的 3 无人能跟,留在原主;成交池 = 2×5 = 10,平分双方净 0 → 筹码 8/5 不变。
    const used: Card[] = [
      card(4, 2), card(2, 1), card(5, 3), card(3, 2),
      card(1, 0), card(13, 1), card(12, 2), card(11, 3), card(10, 1),
    ];
    const rest: Card[] = [];
    for (let suit = 0; suit < 4; suit++) {
      for (let rank = 1; rank <= 13; rank++) {
        if (!used.some((c) => c.rank === rank && c.suit === suit)) rest.push(card(rank, suit));
      }
    }
    rigTable({ game: 'holdem', shoe: [...used, ...rest], aiChips: 8, playerChips: 5 });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'deal'); // 双方盲注阶段即全押,自动发完公共牌摊牌
    const snap = await omState(world);
    expect(snap.winner).toBe('split');
    expect(snap.lastHoldem!.pot).toBe(10);
    expect(snap.ai.chips).toBe(8);
    expect(snap.player.chips).toBe(5);
    await world.stop();
  });

  it('德州:单街封顶后不能常规加注(报错如实说明),底池只显示已成交部分', async () => {
    rigTable({ game: 'holdem' }); // 默认 1000/1000,庄位=玩家
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'deal');
    // 翻牌前:玩家直接加注到封顶 200,AI 跟注 → 翻牌。
    await act(world, 'raise', { amount: 200 });
    await tool(world, 'holdem_act', { action: 'call' });
    let snap = await omState(world);
    expect(snap.phase).toBe('flop');
    expect(snap.pot).toBe(400);
    // 翻牌:AI 过牌(非庄位先手),玩家下注 200(封顶)。
    await tool(world, 'holdem_act', { action: 'check' });
    snap = await omState(world);
    expect(snap.toAct).toBe('player');
    await act(world, 'bet', { amount: 200 });
    snap = await omState(world);
    // 总投入 600,其中 200 未跟注 → 底池显示 400(未跟注部分不进已成交池)。
    expect(snap.pot).toBe(400);
    expect(snap.currentBet).toBe(200);
    // 封顶死局:常规加注非法(最小加注 400 > 封顶 200),面板动作被拒。
    await expect(act(world, 'raise', { amount: 300 })).rejects.toThrow();
    await expect(act(world, 'raise', { amount: 400 })).rejects.toThrow();
    // AI 只能跟注 → 转牌,底池 800(四笔 200 全部成交),现注清零。
    await tool(world, 'holdem_act', { action: 'call' });
    snap = await omState(world);
    expect(snap.phase).toBe('turn');
    expect(snap.currentBet).toBe(0);
    expect(snap.pot).toBe(800);
    await world.stop();
  });

  it('德州:全押跟注不足额时,赢家只净得已成交部分,未跟注超出部分留在下注方', async () => {
    // 玩家(庄位)320 筹码,翻牌前加注到封顶 200;AI 只有 120,全押跟注不足额(成交 120)。
    // 牌:AI ♠A ♠K,玩家 ♥2 ♦3,公共牌 ♠Q ♠J ♠9 ♦5 ♣4 → AI 黑桃同花胜。
    // 成交池 = 2×120 = 240:AI +120(120→240),玩家 -120(320→200);玩家未跟的 80 不动。
    const used: Card[] = [
      card(2, 1), card(1, 0), card(3, 2), card(13, 0),
      card(12, 0), card(11, 0), card(9, 0), card(5, 2), card(4, 3),
    ];
    const rest: Card[] = [];
    for (let suit = 0; suit < 4; suit++) {
      for (let rank = 1; rank <= 13; rank++) {
        if (!used.some((c) => c.rank === rank && c.suit === suit)) rest.push(card(rank, suit));
      }
    }
    rigTable({ game: 'holdem', shoe: [...used, ...rest], aiChips: 120, playerChips: 320 });
    const world = worldWith(zeroRng);
    await world.start(new FakeHost());
    await act(world, 'deal');
    await act(world, 'raise', { amount: 200 }); // 玩家加注到封顶
    await tool(world, 'holdem_act', { action: 'call' }); // AI 全押跟注(不足额,110 补到 120)
    const snap = await omState(world);
    expect(snap.winner).toBe('ai');
    expect(snap.lastHoldem!.pot).toBe(240);
    expect(snap.ai.chips).toBe(240);
    expect(snap.player.chips).toBe(200);
    await world.stop();
  });

  it('德州:牌力评估(同花>葫芦、轮子顺子、7 选 5)', () => {
    // A 高同花 vs 葫芦:同花赢。
    const flush = bestPokerHand([card(1, 0), card(13, 0), card(12, 0), card(5, 0), card(3, 0), card(9, 2), card(9, 3)]);
    expect(flush.rank.cat).toBe(5);
    // 轮子:A-2-3-4-5 是顺子(顶张 5)。
    const wheel = bestPokerHand([card(1, 0), card(2, 1), card(3, 2), card(4, 3), card(5, 1), card(13, 2), card(12, 3)]);
    expect(wheel.rank.cat).toBe(4);
    expect(wheel.rank.keys[0]).toBe(5);
    // 两对 + 踢脚:比较取高对在前。
    const twoPair = bestPokerHand([card(13, 0), card(13, 1), card(9, 2), card(9, 3), card(5, 0), card(6, 1), card(7, 2)]);
    expect(twoPair.rank.cat).toBe(2);
    expect(twoPair.rank.keys).toEqual([13, 9, 7]);
    // 四条 vs 葫芦。
    const quads = bestPokerHand([card(9, 0), card(9, 1), card(9, 2), card(9, 3), card(5, 0), card(5, 1), card(6, 2)]);
    const boat = bestPokerHand([card(13, 0), card(13, 1), card(13, 2), card(5, 0), card(5, 1), card(2, 2), card(3, 3)]);
    expect(comparePokerHands(quads.rank, boat.rank)).toBeGreaterThan(0);
  });

  it('主动邀约:开启且空桌挂载时发 casino.invite;进行中对局或默认关闭时不发', async () => {
    // 默认关:不发。
    const off = worldWith(zeroRng);
    const offHost = new FakeHost();
    await off.start(offHost);
    expect(offHost.events.some((e) => e.type === 'casino.invite')).toBe(false);
    await off.stop();

    // 开 + 空桌:发。
    const on = worldWith(zeroRng, { proactiveInvite: true });
    const onHost = new FakeHost();
    await on.start(onHost);
    const invite = onHost.events.find((e) => e.type === 'casino.invite');
    expect(invite).toBeDefined();
    expect(invite!.text).toContain('月下牌桌');
    expect(onHost.pushOpts.at(-1)?.trigger).toBe('flush');
    await on.stop();

    // 开但对局进行中:不发(不催)。
    rigTable({ game: 'blackjack' });
    const busy = worldWith(zeroRng, { proactiveInvite: true });
    const busyHost = new FakeHost();
    await busy.start(busyHost);
    expect(busyHost.events.some((e) => e.type === 'casino.invite')).toBe(false);
    await busy.stop();
  });
});

describe('开局随机先后手 / 德州手数上限', () => {
  /** 单独注入先后手随机源;洗牌源可另给(zeroRng 的抽鬼牌发牌会当场分出胜负)。 */
  function worldWithFirst(firstMoverRng: () => number, rng: () => number = zeroRng, dir = scratchDir): CasinoWorld {
    const ctx = fakeWorldContext(CASINO, { scratchDir: dir });
    Object.assign(ctx.cfg, { dealDelayMs: 0 });
    return new CasinoWorld({ cfg: ctx.cfg, timezone: 'Asia/Shanghai', dataDir: ctx.dataDir, botDir: ctx.botDir, rng, firstMoverRng });
  }

  /** 可预测但不极端的洗牌源(避免 zeroRng 的固定牌序)。 */
  function seededRng(): () => number {
    let seed = 7;
    return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  }

  it('抽鬼牌:先手由随机源决定,AI 先手时发通知而不是固定玩家先抽', async () => {
    const world = worldWithFirst(() => 0.1, seededRng());
    const host = new FakeHost();
    await world.start(host);
    const snap = await act(world, 'newgame', { game: 'oldmaid' });
    expect(snap.winner).toBeNull();
    expect(snap.turnOwner).toBe('ai');
    expect(host.events.some((e) => e.type === 'oldmaid.turn')).toBe(true);
    await expect(act(world, 'draw', { index: 0 })).rejects.toThrow();
    await world.stop();
  });

  it('德州:首手庄位随机,之后每手轮换', async () => {
    const world = worldWithFirst(() => 0.1);
    await world.start(new FakeHost());
    await act(world, 'newgame', { game: 'holdem' });
    const first = await act(world, 'deal');
    expect(first.button).toBe('ai');
    expect(first.toAct).toBe('ai');
    await tool(world, 'holdem_act', { action: 'fold' });
    expect((await omState(world)).button).toBe('player'); // 下一手轮换
    await world.stop();
  });

  it('花札:首局先手随机,之后每局轮换', async () => {
    const world = worldWithFirst(() => 0.1);
    await world.start(new FakeHost());
    const first = await act(world, 'newgame', { game: 'hanafuda' });
    expect(first.turnOwner).toBe('ai');
    const h = (world as unknown as { state: TableState }).state.hanafuda!;
    h.playerHand = [{ rank: 1, suit: 2, id: 0 }];
    h.aiHand = [{ rank: 2, suit: 2, id: 0 }];
    h.field = [];
    h.deck = [];
    await tool(world, 'hanafuda_act', { action: 'play', index: 0 });
    await act(world, 'hanafudaPlay', { index: 0 });
    expect(h.round).toBe(2);
    expect(h.turnOwner).toBe('player');
    await world.stop();
  });

  it('21 点:选「随机坐庄」由引擎掷币决定庄家', async () => {
    const aiDealer = worldWithFirst(() => 0.1, zeroRng, mkdtempSync(join(tmpdir(), 'casino-bj-ai-')));
    await aiDealer.start(new FakeHost());
    expect((await act(aiDealer, 'newgame', { game: 'blackjack', dealer: 'random' })).aiRole).toBe('dealer');
    await aiDealer.stop();

    const meDealer = worldWithFirst(() => 0.9, zeroRng, mkdtempSync(join(tmpdir(), 'casino-bj-me-')));
    await meDealer.start(new FakeHost());
    expect((await act(meDealer, 'newgame', { game: 'blackjack', dealer: 'random' })).aiRole).toBe('player');
    await meDealer.stop();
  });

  it('德州手数上限:打满即结束本场,不能再发下一手', async () => {
    const world = worldWithFirst(() => 0.9);
    await world.start(new FakeHost());
    const lobby = await act(world, 'newgame', { game: 'holdem', handLimit: 2 });
    expect(lobby.handLimit).toBe(2);
    await act(world, 'deal');
    const afterFirst = await act(world, 'fold'); // 第 1 手:玩家是庄位,先行动
    expect(afterFirst.matchOver).toBe(false);
    await act(world, 'deal');
    await tool(world, 'holdem_act', { action: 'fold' }); // 第 2 手:AI 是庄位,先行动
    const afterSecond = await omState(world);
    expect(afterSecond.round).toBe(2);
    expect(afterSecond.matchOver).toBe(true);
    await expect(act(world, 'deal')).rejects.toThrow();
    // 打满的场次不再算「可续局」:离开后再开同游戏会直接归档重开。
    const lobby2 = await act(world, 'leave');
    expect((lobby2.pausedGames as string[]).includes('holdem')).toBe(false);
    await world.stop();
  });

  it('德州手数上限:留空 = 不限;非法值被拒且不动当前对局', async () => {
    const world = worldWithFirst(() => 0.9);
    await world.start(new FakeHost());
    const lobby = await act(world, 'newgame', { game: 'holdem' });
    expect(lobby.handLimit).toBeNull();
    await act(world, 'deal');
    expect((await act(world, 'fold')).matchOver).toBe(false);
    await expect(act(world, 'newgame', { game: 'holdem', handLimit: 0 })).rejects.toThrow();
    await expect(act(world, 'newgame', { game: 'holdem', handLimit: 'abc' })).rejects.toThrow();
    await expect(act(world, 'newgame', { game: 'holdem', handLimit: 1000 })).rejects.toThrow();
    expect((await omState(world)).game).toBe('holdem');
    await world.stop();
  });
});
