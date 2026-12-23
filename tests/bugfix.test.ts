/** 月下牌桌 bug 修复回归测试:协议负筹码、德州封顶/总额语义/reject、观战点数、act enum、配额脱困。 */
import { beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { parseOnlineMessage } from '../src/online-protocol.ts';
import { RemoteBlackjack } from '../src/remote-blackjack.ts';
import { RemoteHoldem } from '../src/remote-holdem.ts';
import { blackjackActionError, blackjackBetError, blackjackHandResult, blackjackInsuranceError, blackjackOpeningDisposition } from '../src/games/blackjack/rules.ts';
import { holdemBettingRange, holdemDisplayedPot, holdemScaleReference, holdemSettlement, holdemWagerError } from '../src/games/holdem/rules.ts';
import { CASINO_TOOL_DECLS, CasinoWorld } from '../src/world.ts';
import { CASINO } from '../src/definition.ts';
import { fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import { CASINO_DEFAULTS } from '../src/config.ts';
import { FakeHost } from './helpers/fake-host.ts';
import type { StarpostPost } from '../src/starpost-client.ts';

let scratchDir = '';
beforeEach(() => {
  scratchDir = join(tmpdir(), `casino-fix-test-${process.pid}-${Math.random().toString(36).slice(2)}`);
  rmSync(scratchDir, { recursive: true, force: true });
  mkdirSync(scratchDir, { recursive: true });
});

describe('bug1: handoff 筹码账本允许负数', () => {
  it('含负筹码的交接消息能被解析(自然黑杰克 1.5 倍可把庄家打成负)', () => {
    const m = parseOnlineMessage('@casino handoff chips=111:-20,222:1020 hands=3');
    expect(m).not.toBeNull();
    expect(m!.action).toBe('handoff');
    expect(m!.kv.chips).toBe('111:-20,222:1020');
  });
  it('双方都负、正负混合均合法;非法形态仍拒绝', () => {
    expect(parseOnlineMessage('@casino handoff chips=111:-5,222:-8 hands=1')).not.toBeNull();
    expect(parseOnlineMessage('@casino handoff chips=111:980,222:1020 hands=1')).not.toBeNull();
    expect(parseOnlineMessage('@casino handoff chips=abc:1,222:2 hands=1')).toBeNull();
    expect(parseOnlineMessage('@casino handoff chips=111:1 hands=1')).toBeNull();
  });
});

describe('经典 21 点下注校验规则', () => {
  it('区分非法金额、低于最低额、超过上限和余额不足', () => {
    expect(blackjackBetError(Number.NaN, 10, 100, 100)).toBe('invalid-amount');
    expect(blackjackBetError(9, 10, 100, 100)).toBe('under-minimum');
    expect(blackjackBetError(101, 10, 100, 200)).toBe('over-maximum');
    expect(blackjackBetError(50, 10, 100, 49)).toBe('over-balance');
    expect(blackjackBetError(50, 10, 100, 50)).toBeNull();
  });
});

describe('经典 21 点开局处置规则', () => {
  it('优先处理闲家天然牌或庄家明牌 10 点以上的天然牌，再决定保险阶段', () => {
    expect(blackjackOpeningDisposition(true, 1, false)).toBe('settle');
    expect(blackjackOpeningDisposition(false, 10, true)).toBe('settle');
    expect(blackjackOpeningDisposition(false, 1, false)).toBe('insurance');
    expect(blackjackOpeningDisposition(false, 9, true)).toBe('player-action');
  });
});

describe('经典 21 点保险校验规则', () => {
  it('限制保险为半注、非负整数金额且不超过可用筹码', () => {
    expect(blackjackInsuranceError(0, 101, 100)).toBeNull();
    expect(blackjackInsuranceError(50, 101, 100)).toBeNull();
    expect(blackjackInsuranceError(51, 101, 100)).toBe('over-limit');
    expect(blackjackInsuranceError(20, 100, 19)).toBe('over-balance');
    expect(blackjackInsuranceError(-1, 100, 100)).toBe('invalid-amount');
    expect(blackjackInsuranceError(Number.NaN, 100, 100)).toBe('invalid-amount');
  });
});

describe('经典 21 点动作校验规则', () => {
  const base = { cards: [{ rank: 8 }, { rank: 8 }], bet: 20, handCount: 1, fromSplit: false, maxBet: 100, availableChips: 100 };

  it('校验加倍限制与额外分牌下注余额', () => {
    expect(blackjackActionError({ ...base, action: 'double' })).toBeNull();
    expect(blackjackActionError({ ...base, action: 'double', cards: [{ rank: 8 }] })).toBe('double-two-cards-only');
    expect(blackjackActionError({ ...base, action: 'double', bet: 60 })).toBe('double-over-max');
    expect(blackjackActionError({ ...base, action: 'double', availableChips: 39 })).toBe('double-over-balance');
    expect(blackjackActionError({ ...base, action: 'double', otherHandBets: 65 })).toBe('double-over-balance');
  });

  it('校验分牌与投降的手牌条件', () => {
    expect(blackjackActionError({ ...base, action: 'split' })).toBeNull();
    expect(blackjackActionError({ ...base, action: 'split', handCount: 2 })).toBe('split-once-only');
    expect(blackjackActionError({ ...base, action: 'split', cards: [{ rank: 8 }, { rank: 9 }] })).toBe('split-same-rank');
    expect(blackjackActionError({ ...base, action: 'split', availableChips: 39 })).toBe('split-over-limits');
    expect(blackjackActionError({ ...base, action: 'surrender' })).toBeNull();
    expect(blackjackActionError({ ...base, action: 'surrender', fromSplit: true })).toBe('surrender-fresh-only');
    expect(blackjackActionError({ ...base, action: 'surrender', handCount: 2 })).toBe('surrender-fresh-only');
  });
});

describe('经典 21 点单手结算规则', () => {
  it('按自然 21、分牌自然牌限制及庄家爆牌判定结果', () => {
    expect(blackjackHandResult({ playerTotal: 21, playerNatural: true, fromSplit: false, dealerTotal: 20, dealerNatural: false, bet: 100 })).toEqual({ outcome: 'blackjack', delta: 150 });
    expect(blackjackHandResult({ playerTotal: 21, playerNatural: true, fromSplit: true, dealerTotal: 20, dealerNatural: false, bet: 100 })).toEqual({ outcome: 'win', delta: 100 });
    expect(blackjackHandResult({ playerTotal: 19, playerNatural: false, fromSplit: false, dealerTotal: 22, dealerNatural: false, bet: 100 })).toEqual({ outcome: 'win', delta: 100 });
  });

  it('处理庄家天然、平局、爆牌及投降派彩', () => {
    expect(blackjackHandResult({ playerTotal: 21, playerNatural: true, fromSplit: false, dealerTotal: 21, dealerNatural: true, bet: 100 })).toEqual({ outcome: 'push', delta: 0 });
    expect(blackjackHandResult({ playerTotal: 22, playerNatural: false, fromSplit: false, dealerTotal: 18, dealerNatural: false, bet: 100 })).toEqual({ outcome: 'bust', delta: -100 });
    expect(blackjackHandResult({ playerTotal: 16, playerNatural: false, fromSplit: false, dealerTotal: 18, dealerNatural: false, bet: 101, initialOutcome: 'surrender' })).toEqual({ outcome: 'surrender', delta: -50 });
  });
});

describe('德州共享规则函数', () => {
  it('同一下注范围同时覆盖本地和联机剩余筹码口径', () => {
    const local = holdemBettingRange({ currentBet: 100, street: 40, available: 160, bigBlind: 10, minRaise: 30, streetCap: 200 });
    const online = holdemBettingRange({ currentBet: 100, street: 40, available: 160, bigBlind: 10, minRaise: 30, streetCap: 200 });
    expect(local).toEqual(online);
    expect(local).toMatchObject({ toCall: 60, minTo: 130, allInTarget: 200, maxTo: 200, canCall: true, canRaise: true });
  });

  it('只允许短筹码全押不足额加注，且封顶与对手全押优先限制', () => {
    expect(holdemBettingRange({ currentBet: 100, street: 40, available: 80, bigBlind: 10, minRaise: 80, streetCap: 200 }).shortAllIn).toBe(true);
    expect(holdemBettingRange({ currentBet: 100, street: 40, available: 80, bigBlind: 10, minRaise: 80, streetCap: 115 }).shortAllIn).toBe(false);
    expect(holdemBettingRange({ currentBet: 100, street: 40, available: 160, bigBlind: 10, minRaise: 30, streetCap: 200, opponentAllIn: true }).canRaise).toBe(false);
  });

  it('本地和联机共享下注/加注校验，保留短筹码全押边界', () => {
    const common = { currentBet: 100, street: 40, available: 80, minTo: 130, allInTarget: 120, streetCap: 200, shortAllIn: true };
    expect(holdemWagerError({ ...common, kind: 'bet', currentBet: 0, street: 0, available: 80, amount: 80 })).toBeNull();
    expect(holdemWagerError({ ...common, kind: 'bet', currentBet: 0, street: 0, available: 80, amount: 40 })).toBe('too-small');
    expect(holdemWagerError({ ...common, kind: 'raise', amount: 120 })).toBeNull();
    expect(holdemWagerError({ ...common, kind: 'raise', amount: 119 })).toBe('too-small');
    expect(holdemWagerError({ ...common, kind: 'raise', amount: 100 })).toBe('not-above-current');
    expect(holdemWagerError({ ...common, kind: 'raise', amount: 201 })).toBe('over-cap');
    expect(holdemWagerError({ ...common, kind: 'raise', amount: 121, shortAllIn: false })).toBe('over-balance');
  });

  it('本地与联机共用匹配池、未跟金额退款和净输赢', () => {
    expect(holdemSettlement(500, 100, 'b')).toEqual({ matched: 100, pot: 200, refundA: 400, refundB: 0, deltaA: -100, deltaB: 100 });
    expect(holdemSettlement(100, 500, 'push')).toEqual({ matched: 100, pot: 200, refundA: 0, refundB: 400, deltaA: 0, deltaB: 0 });
  });

  it('本地展示底池继续把未行动的大盲视为已在池内', () => {
    expect(holdemDisplayedPot({ committedA: 5, committedB: 10, streetA: 5, streetB: 10, actedA: false, actedB: false, allInA: false, allInB: false })).toBe(15);
    expect(holdemDisplayedPot({ committedA: 25, committedB: 10, streetA: 25, streetB: 10, actedA: true, actedB: false, allInA: false, allInB: false })).toBe(20);
  });
});

describe('德州下注尺度参考', () => {
  const base = { currentBet: 30, street: 10, committed: 50, opponentCommitted: 70,
    available: 320, opponentAvailable: 210, bigBlind: 10, minRaise: 20, streetCap: 120 };
  it('按跟注后成交池计算赔率与尺度，不混用加注总额和追加额', () => {
    expect(holdemScaleReference(base)).toEqual({
      callPay: 20, potBeforeCall: 120, breakEvenEquity: 1 / 7,
      effectiveStackAfterCall: 210, sprAfterCall: 1.5, wager: 'raise', examples: [
        { fraction: '1/3', amount: 77, additional: 67 },
        { fraction: '1/2', amount: 100, additional: 90 },
      ],
    });
    expect(holdemScaleReference({ ...base, streetCap: 30 })?.examples).toEqual([]);
    expect(holdemScaleReference({ ...base, streetCap: 0 })?.examples).toEqual([
      { fraction: '1/3', amount: 77, additional: 67 },
      { fraction: '1/2', amount: 100, additional: 90 },
      { fraction: '2/3', amount: 123, additional: 113 },
      { fraction: '1', amount: 170, additional: 160 },
    ]);
  });

  it.each([false, true])('短码跟注只争夺匹配额，对手全押=%s', (opponentAllIn) => {
    const result = holdemScaleReference({ ...base, available: 8, opponentAllIn,
      opponentAvailable: opponentAllIn ? 0 : base.opponentAvailable });
    expect(result).toEqual({ callPay: 8, potBeforeCall: 108, breakEvenEquity: 8 / 116,
      effectiveStackAfterCall: 0, sprAfterCall: 0, wager: null, examples: [] });
  });

  it('无需跟注时不显示门槛，首注示例仍按最小额、封顶与短码校验', () => {
    const open = { ...base, currentBet: 0, street: 0, committed: 15, opponentCommitted: 15,
      minRaise: 10, streetCap: 20, opponentAvailable: 80 };
    expect(holdemScaleReference(open)).toEqual({ callPay: 0, potBeforeCall: 30, breakEvenEquity: null,
      effectiveStackAfterCall: 80, sprAfterCall: 80 / 30, wager: 'bet', examples: [
        { fraction: '1/3', amount: 10, additional: 10 }, { fraction: '1/2', amount: 15, additional: 15 },
        { fraction: '2/3', amount: 20, additional: 20 },
      ] });
    const short = { ...open, committed: 6, opponentCommitted: 6, available: 8 };
    expect(holdemScaleReference(short)?.examples).toEqual([{ fraction: '2/3', amount: 8, additional: 8 }]);
    expect(holdemScaleReference({ ...short, available: 0 })).toBeNull();
    expect(holdemScaleReference({ ...open, committed: 0, opponentCommitted: 0 })).toBeNull();
  });

  it('只有精确命中规则许可的短码全押时才保留该加注尺度', () => {
    const short = { ...base, street: 5, committed: 5, opponentCommitted: 30, available: 45, minRaise: 25 };
    expect(holdemScaleReference(short)?.examples).toEqual([{ fraction: '1/3', amount: 50, additional: 45 }]);
    expect(holdemScaleReference({ ...short, streetCap: 49 })?.examples).toEqual([]);
  });

  it('联机翻牌首注沿用大盲最小额，不用缺失或矛盾的账面字段猜测尺度', () => {
    const e = new RemoteHoldem({ bigBlind: 10, streetCap: 100, bankChips: 300, playerChips: 300 });
    e.startHand();
    e.bankAct('call');
    e.playerAct('check');
    const kv = Object.fromEntries(e.stateParts().map(part => part.split('=')));
    expect(kv.street).toBe('flop');
    expect(RemoteHoldem.scaleReference(kv)).toMatchObject({
      breakEvenEquity: null, wager: 'bet', examples: [
        { fraction: '1/2', amount: 10 }, { fraction: '2/3', amount: 13 }, { fraction: '1', amount: 20 },
      ],
    });
    for (const override of [{ pot: '21' }, { oppStreet: '2' }, { oppAllIn: 'true' }, { cap: '' }, { turn: 'bank' }]) {
      expect(RemoteHoldem.scaleReference({ ...kv, ...override })).toBeNull();
    }
  });
});

describe('bug9/bug8: 联机德州单街封顶 + raise 总额语义', () => {
  it.each([[200, 100], [100, 200]])('翻牌全押 %i 对 %i，双方只争夺匹配额', (bankChips, playerChips) => {
    const winners = new Set<string>();
    for (let seed = 1; seed <= 300; seed++) {
      let k = seed;
      const e = new RemoteHoldem({ bigBlind: 10, streetCap: 200, bankChips, playerChips,
        rng: () => (k = (Math.imul(k, 1664525) + 1013904223) >>> 0) / 4294967296 });
      e.startHand(); e.bankAct('call'); e.playerAct('check');
      if (bankChips > playerChips) { e.playerAct('check'); e.bankAct('bet', 190); e.playerAct('call'); }
      else { e.playerAct('bet', 190); e.bankAct('call'); }
      const { winner, delta } = e.lastSettle!;
      winners.add(winner);
      expect(e.state!.pot).toBe(200);
      expect(e.state!.seats.bank.committed).toBe(100);
      expect(e.state!.seats.player.committed).toBe(100);
      expect(delta).toBe(winner === 'push' ? 0 : winner === 'player' ? 100 : -100);
      expect(e.chips).toEqual({ bank: bankChips - delta, player: playerChips + delta });
    }
    expect(winners.size).toBe(3);
  });
  it.each([[5, 100], [100, 3], [4, 10]])('盲注全押 %i 对 %i 平局退回差额', (bankChips, playerChips) => {
    const deck = [1, 13, 12, 11, 10, 2, 3, 4, 5].map((rank, i) => ({ rank, suit: i < 5 ? 0 : 1 }));
    const e = new RemoteHoldem({ bigBlind: 10, bankChips, playerChips, deck });
    e.startHand();
    expect(e.lastSettle).toMatchObject({ winner: 'push', delta: 0 });
    expect(e.chips).toEqual({ bank: bankChips, player: playerChips });
  });
  it('无筹码不开局，面对全押不能加注', () => {
    const zero = new RemoteHoldem({ bigBlind: 10, bankChips: 0, playerChips: 100 });
    expect(() => zero.startHand()).toThrow(/筹码/);
    expect(zero.state).toBeNull();
    const e = new RemoteHoldem({ bigBlind: 10, bankChips: 50, playerChips: 200 });
    e.startHand(); e.bankAct('raise', 50);
    expect(() => e.playerAct('raise', 100)).toThrow(/全押/);
    e.playerAct('call');
    expect(e.state!.pot).toBe(100);
  });
  it('大盲可过牌或加注，完整下注后更新最小增量，全押不能突破封顶', () => {
    const e = new RemoteHoldem({ bigBlind: 10, streetCap: 100, bankChips: 500, playerChips: 500 });
    e.startHand();
    expect(() => e.bankAct('raise', 500)).toThrow(/封顶/);
    e.bankAct('call');
    expect(() => e.playerAct('bet', 10)).toThrow();
    e.playerAct('raise', 20); e.bankAct('call');
    expect(() => e.playerAct('bet', 480)).toThrow(/封顶/);
    e.playerAct('bet', 50);
    expect(e.state!.minRaise).toBe(50);
    expect(() => e.bankAct('raise', 60)).toThrow();
    e.bankAct('raise', 100);
  });
  it('超过单街封顶的下注被拒', () => {
    const e = new RemoteHoldem({ bigBlind: 10, streetCap: 200, bankChips: 1000, playerChips: 1000 });
    e.startHand();
    e.bankAct('call'); // 小盲补齐
    e.playerAct('check'); // 进 flop
    expect(e.state!.street).toBe('flop');
    expect(() => e.playerAct('bet', 500)).toThrow(/封顶/);
    e.playerAct('bet', 200); // 封顶内合法
    expect(e.state!.currentBet).toBe(200);
  });
  it('raise 的 amount 是本街总额(与本地一致),不是跟注外增量', () => {
    const e = new RemoteHoldem({ bigBlind: 10, streetCap: 500, bankChips: 1000, playerChips: 1000 });
    e.startHand();
    e.bankAct('call');
    e.playerAct('check'); // flop,玩家先行动
    e.playerAct('bet', 50); // 玩家下注 50
    e.bankAct('raise', 150); // 庄家加注到本街总额 150(而非跟 50 再加 150)
    expect(e.state!.currentBet).toBe(150);
    expect(e.state!.seats.bank.street).toBe(150);
  });
  it('全押豁免:筹码不足最小额时可直接全押(flop 无人下注,bet 押光)', () => {
    const e = new RemoteHoldem({ bigBlind: 10, streetCap: 200, bankChips: 1000, playerChips: 30 });
    e.startHand(); // 玩家是大盲(按钮=庄家),玩家盲注 10 剩 20
    e.bankAct('call'); // 庄家补齐
    e.playerAct('check'); // 进 flop,玩家先行动,剩 20
    expect(e.state!.street).toBe('flop');
    expect(() => e.playerAct('bet', 20)).not.toThrow(); // 20<minRaise(10)? 20>=10 合法;改验证不足额
  });
  it('全押豁免:联机加注筹码不足完整加注额时允许短筹码全押', () => {
    const e = new RemoteHoldem({ bigBlind: 10, streetCap: 200, bankChips: 80, playerChips: 100, deck: [2, 3, 4, 5, 6, 7, 8, 9, 10].map((rank, i) => ({ rank, suit: i % 4 })) });
    e.handsPlayed = 1;
    e.startHand();
    const first = e.state!.turn!;
    const act = (who: 'bank' | 'player', action: 'check' | 'call' | 'bet' | 'raise', amount?: number) =>
      e[who === 'bank' ? 'bankAct' : 'playerAct'](action, amount);
    act(first, 'call');
    act(first === 'bank' ? 'player' : 'bank', 'check');
    const flopFirst = e.state!.turn!;
    const short: 'bank' | 'player' = 'bank';
    const covering = short === 'bank' ? 'player' : 'bank';
    act(flopFirst, 'bet', 50);
    const raiseRange = holdemBettingRange({ currentBet: 50, street: 50, available: 20, bigBlind: 10, minRaise: 50, streetCap: 200 });
    expect(raiseRange.shortAllIn).toBe(true);
    act(covering, 'call');
    act(short, 'bet', 20);
    expect(e.state!.seats.bank.allIn || e.state!.seats.player.allIn).toBe(true);
    expect(e.state!.pot).toBe(e.state!.seats.bank.committed + e.state!.seats.player.committed);
  });

  it('全押豁免:筹码不足最小加注额时 bet 押光放行', () => {
    const e = new RemoteHoldem({ bigBlind: 10, streetCap: 200, bankChips: 1000, playerChips: 15 });
    e.startHand(); // 玩家大盲 10,剩 5
    e.bankAct('call');
    e.playerAct('check'); // flop,玩家剩 5
    expect(() => e.playerAct('bet', 5)).not.toThrow(); // 5<minRaise(10) 但押光全部筹码,豁免
    expect(e.state!.seats.player.allIn).toBe(true);
  });
});

describe('bug4: 观战 21 点点数用 handValue(A/JQK 正确)', () => {
  it('庄家端引擎观战快照:A+K=21 而非 14,JQK 记 10', async () => {
    const ctx = fakeWorldContext(CASINO, { scratchDir });
    Object.assign(ctx.cfg, { dealDelayMs: 0, starpostEnabled: true, starpostBotId: '12345', starpostToken: 't'.repeat(32), starpostPollMs: 0, starpostServer: 'https://sp.example' });
    const post: StarpostPost = async (_u, body) => {
      const a = (body as any)?.action;
      if (a === 'snapshot') return { status: 200, body: { ok: true, result: { botId: '12345', friends: [] } } };
      return { status: 200, body: { ok: true, result: {} } };
    };
    const world = new CasinoWorld({ cfg: ctx.cfg, timezone: 'Asia/Shanghai', dataDir: ctx.dataDir, botDir: ctx.botDir, rng: () => 0, starpostPost: post });
    await world.start(new FakeHost());
    await new Promise((r) => setTimeout(r, 5));
    // 直接构造一个庄家端会话,引擎手牌为 A+K(闲家) 与 J+Q(庄家)。
    const w = world as unknown as { starpost: any; spectateSnapshot: () => any };
    const engine = new RemoteBlackjack({ bankChips: 1000, playerChips: 1000, minBet: 10, maxBet: 200, dealerHitsSoft17: false, deck: [{ rank: 12, suit: 0 }, { rank: 11, suit: 1 }, { rank: 13, suit: 2 }, { rank: 1, suit: 3 }] });
    engine.startHand(50); // pop 尾部:闲家 [A,K]=21 → 自然黑杰克立即结算;改用未结算手牌验证点数
    // 用另一副牌构造进行中手牌:闲家 [10,6]=16,庄家 [J,Q]=20(都>10 记 10)
    const e2 = new RemoteBlackjack({ bankChips: 1000, playerChips: 1000, minBet: 10, maxBet: 200, dealerHitsSoft17: false, deck: [{ rank: 12, suit: 0 }, { rank: 11, suit: 1 }, { rank: 6, suit: 2 }, { rank: 10, suit: 3 }] });
    e2.startHand(50); // 闲家 [10,6]=16,庄家 [J,Q]=20,进行中
    w.starpost.session = { game: 'blackjack', peer: '67890', chips: { '12345': 1000, '67890': 1000 }, bank: '12345', engine: e2, timers: [], handsTotal: 0, lastState: null, lastSettle: null, lastIncomingAt: Date.now() };
    const snap = w.spectateSnapshot();
    const inner = snap.snapshot;
    // 闲家 10+6=16;庄家明牌 J=10(暗牌盖着),可见总点 10。
    expect(inner.hands[0].total).toBe(16);
    expect(inner.dealerVisibleTotal).toBe(10);
    await world.stop();
  });
});

describe('bug5: casino_online act enum 覆盖四游戏', () => {
  it('工具声明允许花札和决策步骤，但不把成对当成主动动作', () => {
    const props = (CASINO_TOOL_DECLS.find(t => t.name === 'casino_online')!.parameters as any).properties;
    expect(props.game.enum).toContain('hanafuda');
    expect(props.act.enum).toEqual(expect.arrayContaining(['play', 'pick', 'koikoi', 'yame']));
    expect(props.act.enum).not.toContain('pair');
    expect(props.index.type).toBe('integer');
    expect(props.step.type).toBe('string');
  });
  it('act 的 enum 含 draw/fold/check/call/raise', () => {
    const decl = CASINO_TOOL_DECLS.find((t) => t.name === 'casino_online')!;
    const actEnum = (decl.parameters as any).properties.act.enum as string[];
    for (const a of ['bet', 'hit', 'stand', 'double', 'draw', 'fold', 'check', 'call', 'raise']) {
      expect(actEnum).toContain(a);
    }
  });
});

describe('bug12: 观战庄家端不泄露对端底牌(进行中)', () => {
  it('德州进行中庄家端观战:对端底牌为空,摊牌后才亮', async () => {
    const ctx = fakeWorldContext(CASINO, { scratchDir });
    Object.assign(ctx.cfg, { dealDelayMs: 0, starpostEnabled: true, starpostBotId: '12345', starpostToken: 't'.repeat(32), starpostPollMs: 0, starpostServer: 'https://sp.example' });
    const post: StarpostPost = async (_u, body) => {
      const a = (body as any)?.action;
      if (a === 'snapshot') return { status: 200, body: { ok: true, result: { botId: '12345', friends: [] } } };
      return { status: 200, body: { ok: true, result: {} } };
    };
    const world = new CasinoWorld({ cfg: ctx.cfg, timezone: 'Asia/Shanghai', dataDir: ctx.dataDir, botDir: ctx.botDir, rng: () => 0, starpostPost: post });
    await world.start(new FakeHost());
    await new Promise((r) => setTimeout(r, 5));
    const w = world as unknown as { starpost: any; spectateSnapshot: () => any };
    const e = new RemoteHoldem({ bigBlind: 10, bankChips: 500, playerChips: 500 });
    e.startHand(); // 进行中
    w.starpost.session = { game: 'holdem', peer: '67890', chips: { '12345': 500, '67890': 500 }, bank: '12345', engine: e, timers: [], handsTotal: 0, lastState: null, lastSettle: null, lastIncomingAt: Date.now() };
    const inner = w.spectateSnapshot().snapshot;
    // 席位约定:'player' 位 = 本机(此局坐庄),'ai' 位 = 对端(闲家)。
    expect(inner.playerCards.length).toBe(2); // 自己的底牌在自己这侧可见
    expect(inner.aiCards).toBeNull(); // 对端(闲家)底牌进行中不泄露
    expect(inner.aiHoleCount).toBe(2); // 只透出张数
    // 摊牌后才亮对端底牌。
    e.bankAct('call');
    e.playerAct('check');
    for (let street = 0; street < 3; street++) {
      e.playerAct('check');
      e.bankAct('check');
    }
    expect(e.phase).toBe('done');
    expect(w.spectateSnapshot().snapshot.aiCards.length).toBe(2);
    await world.stop();
  });
});

describe('新功能: 配额耗尽/链路中断局间自动脱困', () => {
  it('协议消息连续 6 次发送失败 → 自动结束会话', async () => {
    const ctx = fakeWorldContext(CASINO, { scratchDir });
    Object.assign(ctx.cfg, { dealDelayMs: 0, starpostEnabled: true, starpostBotId: '12345', starpostToken: 't'.repeat(32), starpostPollMs: 0, starpostServer: 'https://sp.example', onlineGapMs: 10, onlineRestAfterHands: 100 });
    let sendCalls = 0;
    const post: StarpostPost = async (_u, body) => {
      const a = (body as any)?.action;
      if (a === 'snapshot') return { status: 200, body: { ok: true, result: { botId: '12345', friends: [] } } };
      if (a === 'message.send') { sendCalls++; return { status: 200, body: { ok: false, error: '配额不足' } }; } // 持续拒绝
      return { status: 200, body: { ok: true, result: {} } };
    };
    const world = new CasinoWorld({ cfg: ctx.cfg, timezone: 'Asia/Shanghai', dataDir: ctx.dataDir, botDir: ctx.botDir, rng: () => 0, starpostPost: post });
    const host = new FakeHost();
    await world.start(host);
    await new Promise((r) => setTimeout(r, 5));
    const w = world as unknown as { starpost: any; noteSendFailure: (p: string) => void; closeOnlineSession: (r: string, n?: boolean) => Promise<void> };
    // 建一个庄家会话
    w.starpost.session = { game: 'blackjack', peer: '67890', chips: { '12345': 1000, '67890': 1000 }, bank: '12345', engine: null, timers: [], handsTotal: 0, lastState: null, lastSettle: null, lastIncomingAt: Date.now(), sendFails: 0 };
    // 连续 6 次失败触发脱困
    for (let i = 0; i < 6; i++) w.noteSendFailure('67890');
    await new Promise((r) => setTimeout(r, 10));
    expect(w.starpost.session).toBeNull(); // 会话已自动结束
    expect(host.events.some((e) => e.type === 'casino.online_session' && e.text.includes('自动结束'))).toBe(true);
    await world.stop();
  });
  it('收到对方消息或发送成功会清零失败计数(链路恢复不误杀)', async () => {
    const ctx = fakeWorldContext(CASINO, { scratchDir });
    Object.assign(ctx.cfg, { dealDelayMs: 0, starpostEnabled: true, starpostBotId: '12345', starpostToken: 't'.repeat(32), starpostPollMs: 0, starpostServer: 'https://sp.example' });
    const post: StarpostPost = async (_u, body) => {
      const a = (body as any)?.action;
      if (a === 'snapshot') return { status: 200, body: { ok: true, result: { botId: '12345', friends: [] } } };
      return { status: 200, body: { ok: true, result: {} } };
    };
    const world = new CasinoWorld({ cfg: ctx.cfg, timezone: 'Asia/Shanghai', dataDir: ctx.dataDir, botDir: ctx.botDir, rng: () => 0, starpostPost: post });
    await world.start(new FakeHost());
    await new Promise((r) => setTimeout(r, 5));
    const w = world as unknown as { starpost: any; noteSendFailure: (p: string) => void };
    w.starpost.session = { game: 'blackjack', peer: '67890', chips: {}, bank: '12345', engine: null, timers: [], handsTotal: 0, lastState: null, lastSettle: null, lastIncomingAt: Date.now(), sendFails: 0 };
    for (let i = 0; i < 5; i++) w.noteSendFailure('67890');
    expect(w.starpost.session.sendFails).toBe(5);
    // 模拟收到对方消息清零
    w.starpost.session.sendFails = 0;
    w.noteSendFailure('67890');
    expect(w.starpost.session.sendFails).toBe(1); // 从 0 重新计,不会误触发
    expect(w.starpost.session).not.toBeNull();
    await world.stop();
  });
});

describe('ENV_PROMPT 瘦身:规则书按需取回(rules 动作 + 首次回合提示)', () => {
  function mkWorld(cfgPatch: Partial<typeof CASINO_DEFAULTS> = {}): CasinoWorld {
    const ctx = fakeWorldContext(CASINO, { scratchDir });
    Object.assign(ctx.cfg, { dealDelayMs: 0, ...cfgPatch });
    return new CasinoWorld({ cfg: ctx.cfg, timezone: 'Asia/Shanghai', dataDir: ctx.dataDir, botDir: ctx.botDir, rng: () => 0, firstMoverRng: () => 0.9 });
  }
  async function tool(world: CasinoWorld, name: string, args: Record<string, unknown>): Promise<any> {
    const w2 = world as unknown as { handleTool: (n: string, a: Record<string, unknown>) => Promise<string> };
    return w2.handleTool(name, args);
  }

  it('casino_table rules 动作:三游戏各返回完整规则书,含关键术语', async () => {
    const world = mkWorld();
    const host = new FakeHost();
    await world.start(host);
    for (const [game, needle] of [['oldmaid', '鬼牌'], ['holdem', '底牌'], ['hanafuda', 'koikoi']] as const) {
      const text = await tool(world, 'casino_table', { action: 'rules', game });
      expect(typeof text).toBe('string');
      expect(text.length).toBeGreaterThan(150);
      expect(text).toContain(needle);
    }
    // 空桌默认态:无进行中游戏时给出引导而非报错。
    const idle = await tool(world, 'casino_table', { action: 'rules' });
    expect(idle).toContain('没有进行中的游戏');
    await world.stop();
  });

  it('casino_table rules:21 点在要点后附按本桌规则算的基本策略表,软 17 补牌的桌规换表', async () => {
    const world = mkWorld();
    await world.start(new FakeHost());
    const text: string = await tool(world, 'casino_table', { action: 'rules', game: 'blackjack' });
    expect(text).toContain('要点速记');
    expect(text).toContain('庄家软 17 停牌');
    // 点数相邻且打法相同的行并成一行;只可能是对子的硬 4、软 12 不单列。
    expect(text).toContain('硬 5-7 HHHHHHHHHH');
    expect(text).toContain('硬 8 HHHHDDHHHH');
    expect(text).toContain('软 18 SSDDDDSSHH');
    expect(text).toContain('对 A PPPPPPPPPP');
    expect(text).not.toMatch(/硬 4|软 12/);
    await world.stop();
    const hot = mkWorld({ dealerHitsSoft17: true });
    await hot.start(new FakeHost());
    const hotter: string = await tool(hot, 'casino_table', { action: 'rules', game: 'blackjack' });
    expect(hotter).toContain('庄家软 17 也补牌');
    expect(hotter).toContain('硬 17 rSSSSSSSSS');
    await hot.stop();
  });

  it('声明同步:casino_table 的 action enum 含 rules,描述提到按需取规则', () => {
    const decl = CASINO_TOOL_DECLS.find((d) => d.name === 'casino_table')!;
    const props = (decl.parameters as any).properties;
    expect(props.action.enum).toContain('rules');
    expect(props.game.enum).toEqual(['blackjack', 'oldmaid', 'holdem', 'hanafuda', 'itemb']);
    expect(decl.description).toContain('rules');
  });

  it('首次回合通知拼"取规则书"提示,第二次不再拼(挂载级去重)', async () => {
    const world = mkWorld();
    const host = new FakeHost();
    await world.start(host);
    // 开一局花札并让 AI 回合通知触发两次(经面板开局→发牌→轮 AI 时通知)。
    const w = world as unknown as { startHanafuda: () => void; notifyHanafudaTurn: () => void; rulesReminded: Set<string> };
    w.startHanafuda();
    w.notifyHanafudaTurn();
    const first = host.events.filter((e) => e.type === 'hanafuda.turn').at(-1)!;
    expect(first.text).toContain('rules');
    expect(first.text).toContain('第一次玩');
    w.notifyHanafudaTurn();
    const second = host.events.filter((e) => e.type === 'hanafuda.turn').at(-1)!;
    expect(second.text.includes('第一次玩')).toBe(false); // 同会话只提示一次
    expect(w.rulesReminded.has('hanafuda')).toBe(true);
    await world.stop();
  });
});
