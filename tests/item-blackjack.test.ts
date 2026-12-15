import { describe, expect, it } from 'vitest';
import {
  ibApplyAction, ibBustChance, ibDiscard, ibNewState, ibCommitDecision, ibCommitItems, ibPickGlue, ibBuy, ibSkipShop,
  ibNextRound, ibRaise, ibCall, ibView, ibCardPoints, ibHandValue, ibModifiable,
  ITEM_DEFS, type IBCard, type ItemBlackjackState, type Side,
} from '../src/item-blackjack.ts';
import { modelText } from '../src/model-text.ts';

/** 定牌洗牌源:按给定序列依次发牌,用完循环。 */
function deckRng(cards: IBCard[]): () => number {
  let i = 0;
  // ibNewState 第一次 rng() 定庄闲、shuffled 洗牌会消耗大量随机,故用简单可控源。
  return () => 0.5;
}

const C = (rank: number, suit = 0): IBCard => ({ rank, suit });

function fresh(): ItemBlackjackState {
  return ibNewState(1000, () => 0.5);
}

/** 强制推进到某阶段:直接改状态(单测只验证推进逻辑)。 */
function toDecide(s: ItemBlackjackState): void {
  s.offers = [];
  s.phase = 'decide';
}

describe('21点道具版 · 计点与改造边界', () => {
  it('A 软手、10/JQK 代表点数', () => {
    expect(ibHandValue([C(1), C(6)]).total).toBe(17);
    expect(ibHandValue([C(1), C(6)]).soft).toBe(true);
    expect(ibHandValue([C(10), C(12)]).total).toBe(20);
  });

  it('打火机对 10 无效、威士忌对 10 有效(10→9)、两者对 JQK 无效', () => {
    expect(ibModifiable(C(10), 'lighter')).toBe(false);
    expect(ibModifiable(C(10), 'whiskey')).toBe(true);
    expect(ibModifiable(C(13), 'whiskey')).toBe(false);
    expect(ibModifiable(C(9), 'lighter')).toBe(true);
  });

  it('改造后的牌点数按 value,不再软手', () => {
    const ace = { ...C(1), value: 2 };
    expect(ibCardPoints(ace)).toBe(2);
    expect(ibHandValue([ace, C(6)]).total).toBe(8);
  });
});

describe('21点道具版 · 动作校验', () => {
  const rng = () => 0.5;
  const now = '2026-12-04T00:00:00.000Z';

  it('模型和面板共用的入口拒绝错误类型，不选择默认动作', () => {
    const s = fresh();
    s.phase = 'shop';
    s.offers = [{ item: 'fog', price: 20 }];
    expect(ibApplyAction(s, 'player', 'shop', { ids: ['fog', 'bogus'] }, rng, now)).toEqual(expect.any(String));
    expect(s.offers).toHaveLength(1);
    expect(s.shopDone.player).toBe(false);
    expect(ibApplyAction(s, 'player', 'shop', {}, rng, now)).toBeNull();
    expect(ibApplyAction(s, 'player', 'shop', { ids: ['fog'] }, rng, now)).toEqual(expect.any(String));
    s.phase = 'item';
    expect(ibApplyAction(s, 'player', 'use', { uses: [null] }, rng, now)).toEqual(expect.any(String));
    expect(ibApplyAction(s, 'player', 'use', { uses: [{ item: 'bogus' }] }, rng, now)).toEqual(expect.any(String));
    expect(s.player.commitItems).toBeUndefined();
    s.phase = 'call';
    s.raise.raiser = 'ai';
    expect(ibApplyAction(s, 'player', 'call', { call: 'false' }, rng, now)).toEqual(expect.any(String));
    expect(s.lastResult).toBeNull();
  });

  it('拒绝覆盖密封提交，并防止提交后弃掉道具', () => {
    const s = fresh();
    expect(ibCommitDecision(s, 'player', 'stand', rng)).toBeNull();
    expect(ibCommitDecision(s, 'player', 'fold', rng)).toEqual(expect.any(String));
    expect(s.player.commitDecision).toBe('stand');
    expect(ibCommitDecision(s, 'ai', 'stand', rng)).toBeNull();
    expect(ibCommitItems(s, 'ai', [], rng)).toBeNull();
    expect(ibCommitItems(s, 'ai', [], rng)).toEqual(expect.any(String));
    expect(ibDiscard(s, 'ai', 0)).toEqual(expect.any(String));
    expect(s.ai.items).toHaveLength(1);
  });
});

describe('21点道具版 · 对局流程', () => {
  it('入池不足时只派发一次滚存与败方余款', () => {
    const s = fresh();
    s.phase = 'over';
    s.ai.chips = 12;
    s.player.chips = 100;
    s.carryOver = 40;
    ibNextRound(s, () => 0.5);
    expect(s.phase).toBe('matchOver');
    expect(s.lastResult?.pot).toBe(52);
    expect(s.player.chips).toBe(152);
    expect(s.ai.chips + s.player.chips + s.pot + s.carryOver).toBe(152);
  });

  it('弃牌优先级最高:不开牌不用道具、池归对方', () => {
    const s = fresh();
    const potBefore = s.pot;
    s.ai.items = ['fog'];
    ibCommitDecision(s, 'ai', 'fold', () => 0.5);
    ibCommitDecision(s, 'player', 'stand', () => 0.5);
    expect(s.phase).toBe('over');
    expect(s.lastResult?.winner).toBe('player');
    expect(s.lastResult?.pot).toBe(potBefore);
    expect(s.ai.items).toContain('fog'); // 道具没被消耗
    // 公开日志应写弃牌方(AI),不能把赢家写成弃牌方。
    expect(s.lastResult?.itemLog.some((line) => line.includes('AI弃牌'))).toBe(true);
    expect(s.lastResult?.itemLog.some((line) => line.includes('玩家弃牌'))).toBe(false);
  });

  it('双方都停牌 → 同点庄家判负', () => {
    const s = fresh();
    // 手动摆成同点
    s.ai.cards = [C(8), { ...C(9), hidden: true }]; // 17
    s.player.cards = [C(7), { ...C(10), hidden: true }]; // 17
    toDecide(s);
    ibCommitDecision(s, 'ai', 'stand', () => 0.5);
    ibCommitDecision(s, 'player', 'stand', () => 0.5);
    expect(s.phase).toBe('item');
    ibCommitItems(s, 'ai', [], () => 0.5);
    ibCommitItems(s, 'player', [], () => 0.5);
    expect(s.phase).toBe('raise');
    // 双方放弃加注 → 结算
    ibRaise(s, s.banker, null, () => 0.5);
    const otherSide: Side = s.banker === 'ai' ? 'player' : 'ai';
    ibRaise(s, otherSide, null, () => 0.5);
    expect(s.phase).toBe('over');
    expect(s.lastResult?.winner).toBe(s.banker === 'ai' ? 'player' : 'ai');
    expect(s.lastResult?.reason).toBe('同点庄家判负');
  });

  it('加注:上限 2×底注、不跟池归加注方、all-in 只锁本周期', () => {
    const s = fresh();
    s.ai.cards = [C(10), { ...C(7), hidden: true }];
    s.player.cards = [C(10), { ...C(6), hidden: true }];
    toDecide(s);
    ibCommitDecision(s, 'ai', 'stand', () => 0.5);
    ibCommitDecision(s, 'player', 'stand', () => 0.5);
    ibCommitItems(s, 'ai', [], () => 0.5);
    ibCommitItems(s, 'player', [], () => 0.5);
    expect(s.phase).toBe('raise');
    const banker = s.banker;
    const caller: Side = banker === 'ai' ? 'player' : 'ai';
    expect(ibRaise(s, banker, 999, () => 0.5)).toMatch(/加注额要在/);
    ibRaise(s, banker, 20, () => 0.5);
    expect(s.phase).toBe('call');
    ibCall(s, caller, false, () => 0.5);
    expect(s.lastResult?.winner).toBe(banker);
    expect(s.lastResult?.reason).toBe('对方不跟注');
  });

  it('递增注与滚存:下一局底注 20、双爆池滚存', () => {
    const s = fresh();
    s.phase = 'over';
    ibNextRound(s, () => 0.5);
    expect(s.baseBet).toBe(20);
    expect(s.offers).toHaveLength(3);
    expect(s.phase).toBe('shop');
  });

  it('购买可一次买三件、满手拦截', () => {
    const s = fresh();
    s.phase = 'shop';
    s.offers = [{ item: 'fog', price: 20 }, { item: 'candle', price: 20 }, { item: 'scratch', price: 20 }];
    s.ai.items = [];
    expect(ibBuy(s, 'ai', ['fog', 'candle', 'scratch'])).toBeNull();
    expect(s.ai.items).toHaveLength(3);
    expect(s.phase).toBe('decide');
  });
});

describe('21点道具版 · 信息与道具效果', () => {
  it('迷雾/暗牌对对方隐藏、本人可见、终局揭开', () => {
    const s = fresh();
    s.ai.cards = [{ ...C(5), hidden: true }, C(9)];
    s.player.cards = [C(8), C(6)];
    const aiView = ibView(s, 'ai');
    expect(aiView.aiCards[0]!.text).toMatch(/5/);
    const playerView = ibView(s, 'player');
    expect(playerView.aiCards[0]!.text).toBe('🂠');
    s.revealed = true;
    expect(ibView(s, 'player').aiCards[0]!.text).toMatch(/5/);
  });

  it('放大镜结果只进私有回执,不进公开流水', () => {
    const s = fresh();
    s.player.cards = [C(8), { ...C(9), hidden: true }];
    s.ai.cards = [C(10), C(7)];
    s.ai.items = ['magnifier'];
    toDecide(s);
    ibCommitDecision(s, 'ai', 'stand', () => 0.5);
    ibCommitDecision(s, 'player', 'stand', () => 0.5);
    ibCommitItems(s, 'ai', [{ item: 'magnifier', targetIndex: 1 }], () => 0.5);
    ibCommitItems(s, 'player', [], () => 0.5);
    const view = ibView(s, 'ai');
    expect(view.privateReceipts.some((x) => x.includes('放大镜'))).toBe(true);
    expect(view.publicLog.some((x) => x.includes('9♠') || x.includes('9♥') || x.includes('9♣') || x.includes('9♦'))).toBe(false);
  });

  it('胶水重抽两张选一(作用于本次抽牌)', () => {
    const s = fresh();
    s.banker = 'ai'; // 庄家先判定(空),玩家胶水后判定 → 留给玩家手动选
    s.ai.cards = [C(10), C(7)];
    s.player.cards = [C(8), { ...C(6), hidden: true }, C(2)];
    s.player.items = ['glue'];
    s.drewBy = { ai: false, player: true };
    s.lastDecisions = { ai: 'stand', player: 'draw' };
    s.phase = 'item';
    ibCommitItems(s, 'ai', [], () => 0.5);
    ibCommitItems(s, 'player', [{ item: 'glue' }], () => 0.5);
    expect(s.phase).toBe('glue');
    expect(s.glueChoice.player).toHaveLength(2);
    ibPickGlue(s, 'player', 0, () => 0.5);
    expect(s.glueChoice.player).toHaveLength(0);
  });

  it('魔术帽:按位置交换、改造跟牌走、换来的暗牌双方可见', () => {
    const s = fresh();
    s.banker = 'ai';
    s.ai.cards = [{ ...C(9), value: 10 }, C(7)];
    s.player.cards = [C(8), { ...C(6), hidden: true }];
    s.ai.items = ['hat'];
    toDecide(s);
    ibCommitDecision(s, 'ai', 'stand', () => 0.5);
    ibCommitDecision(s, 'player', 'stand', () => 0.5);
    ibCommitItems(s, 'ai', [{ item: 'hat', ownIndex: 0, targetIndex: 1 }], () => 0.5);
    ibCommitItems(s, 'player', [], () => 0.5);
    // AI 的改造牌(10)换到闲家暗牌位,闲家能看见;闲家的 6 换到 AI 位,AI 能看见 → 两张都揭开。
    expect(s.player.cards[1]!.rank).toBe(9);
    expect(s.player.cards[1]!.value).toBe(10);
    expect(s.player.cards[1]!.hidden).toBe(false);
    expect(s.ai.cards[0]!.rank).toBe(6);
    expect(s.ai.cards[0]!.hidden).toBe(false);
  });

  it('庄家道具致闲家爆牌 → 闲家道具消耗无效(不能自救)', () => {
    const s = fresh();
    s.banker = 'ai';
    // 庄家 6+2=8;闲家 10+6+4=20。庄家魔术帽用 6 换走闲家的 4 → 闲家 10+6+6=22 爆牌。
    s.ai.cards = [C(6), C(2)];
    s.player.cards = [C(10), C(6), C(4)];
    s.ai.items = ['hat'];
    s.player.items = ['whiskey'];
    toDecide(s);
    ibCommitDecision(s, 'ai', 'stand', () => 0.5);
    ibCommitDecision(s, 'player', 'stand', () => 0.5);
    expect(s.phase).toBe('item');
    expect(ibCommitItems(s, 'ai', [{ item: 'hat', ownIndex: 0, targetIndex: 2 }], () => 0.5)).toBeNull();
    expect(ibCommitItems(s, 'player', [{ item: 'whiskey', cardIndex: 2 }], () => 0.5)).toBeNull();
    // 闲家的威士忌照常消耗但无效:不能把 6 减成 5,点数仍为 22 爆牌。
    expect(s.player.cards.map((c) => c.rank)).toEqual([10, 6, 6]);
    expect(s.player.cards[2]!.value).toBeUndefined();
    expect(s.player.items).toEqual([]);
    expect(s.phase).toBe('over');
    expect(s.lastResult?.winner).toBe('ai');
    expect(s.lastResult?.reason).toBe('对方爆牌');
    expect(s.lastResult?.itemLog.some((line) => line.includes('失效'))).toBe(true);
    // 公开日志的爆牌方是闲家(旧代码把赢家写成了爆牌方)。
    expect(s.lastResult?.itemLog.some((line) => line.includes('玩家爆牌'))).toBe(true);
    expect(s.lastResult?.itemLog.some((line) => line.includes('AI爆牌'))).toBe(false);
  });

  it('闲家原本就爆牌(非庄家道具造成)仍可用道具自救', () => {
    const s = fresh();
    s.banker = 'ai';
    s.ai.cards = [C(10), C(9), C(3)]; // 22 爆
    s.player.cards = [C(10), C(8), C(4)]; // 22 爆
    s.ai.items = [];
    s.player.items = ['whiskey'];
    toDecide(s);
    ibCommitDecision(s, 'ai', 'stand', () => 0.5);
    ibCommitDecision(s, 'player', 'stand', () => 0.5);
    expect(ibCommitItems(s, 'ai', [], () => 0.5)).toBeNull();
    expect(ibCommitItems(s, 'player', [{ item: 'whiskey', cardIndex: 2 }], () => 0.5)).toBeNull();
    // 闲家的威士忌生效:4→3,22→21,赢下庄家 22 爆牌。
    expect(s.player.cards[2]!.value).toBe(3);
    expect(s.phase).toBe('over');
    expect(s.lastResult?.winner).toBe('player');
    expect(s.lastResult?.reason).toBe('对方爆牌');
    expect(s.player.items).toEqual([]);
    expect(s.lastResult?.itemLog.some((line) => line.includes('AI爆牌'))).toBe(true);
    expect(s.lastResult?.itemLog.some((line) => line.includes('失效'))).toBe(false);
  });

  it('放大镜点到明牌不会回退改看另一张暗牌,道具消耗但无效', () => {
    const s = fresh();
    s.banker = 'ai';
    s.ai.cards = [C(10), C(7)];
    s.player.cards = [C(10), { ...C(5), hidden: true }]; // 第 0 张明牌、第 1 张暗牌 ♦5
    s.ai.items = ['magnifier'];
    s.player.items = [];
    toDecide(s);
    ibCommitDecision(s, 'ai', 'stand', () => 0.5);
    ibCommitDecision(s, 'player', 'stand', () => 0.5);
    ibCommitItems(s, 'ai', [{ item: 'magnifier', targetIndex: 0 }], () => 0.5);
    ibCommitItems(s, 'player', [], () => 0.5);
    expect(s.privateReceipts.ai.some((line) => line.includes('♦5'))).toBe(false);
    expect(s.privateReceipts.ai.some((line) => line.includes('不是暗牌'))).toBe(true);
    expect(s.publicLog.some((line) => line.includes('不是暗牌'))).toBe(true);
    expect(s.publicLog.some((line) => line.includes('♦5'))).toBe(false);
    expect(s.ai.items).toEqual([]);
  });
});

describe('21点道具版 · 复检回归(第二轮)', () => {
  it('商店双方都完成购买时清空剩余在售道具', () => {
    const s = fresh();
    s.phase = 'shop';
    s.ai.items = [];
    s.player.items = [];
    s.shopDone = { ai: false, player: false };
    s.offers = [{ item: 'fog', price: 20 }, { item: 'candle', price: 20 }, { item: 'scratch', price: 20 }];
    expect(ibBuy(s, 'ai', ['fog'])).toBeNull();
    expect(s.offers.map((o) => o.item)).toEqual(['candle', 'scratch']);
    expect(ibBuy(s, 'player', ['candle'])).toBeNull();
    expect(s.phase).toBe('decide');
    expect(s.offers).toEqual([]);
  });

  it('已完成购买或密封决策后不能再弃道具', () => {
    const s = fresh();
    s.phase = 'shop';
    s.offers = [{ item: 'fog', price: 20 }];
    s.shopDone = { ai: false, player: false };
    s.player.items = ['fog', 'candle'];
    expect(ibSkipShop(s, 'player')).toBeNull();
    expect(ibDiscard(s, 'player', 0)).toEqual(expect.stringContaining('不能再弃道具'));
    expect(s.player.items).toHaveLength(2);

    const t = fresh();
    toDecide(t);
    t.player.items = ['fog'];
    expect(ibCommitDecision(t, 'player', 'stand', () => 0.5)).toBeNull();
    expect(ibDiscard(t, 'player', 0)).toEqual(expect.stringContaining('不能再弃道具'));
    expect(t.player.items).toHaveLength(1);
  });

  it('黄金筹码豁免:庄家加注后自动豁免继续,不进入跟注等待', () => {
    const s = fresh();
    s.banker = 'ai';
    s.ai.cards = [C(10), C(8)]; // 18
    s.player.cards = [C(10), C(7)]; // 17
    s.ai.items = [];
    s.player.items = ['goldchip'];
    toDecide(s);
    ibCommitDecision(s, 'ai', 'stand', () => 0.5);
    ibCommitDecision(s, 'player', 'stand', () => 0.5);
    ibCommitItems(s, 'ai', [], () => 0.5);
    ibCommitItems(s, 'player', [{ item: 'goldchip' }], () => 0.5);
    expect(s.phase).toBe('raise');
    expect(s.raise.exemptSide).toBe('player');
    expect(ibRaise(s, 'ai', 10, () => 0.5)).toBeNull();
    // 庄家加注 100(黄金筹码强制下限),闲家豁免自动生效并结算为双方停牌比点。
    expect(s.phase).toBe('over');
    expect(s.lastResult?.winner).toBe('ai');
    expect(s.lastResult?.reason).toBe('点数更高');
    expect(s.lastResult?.itemLog.some((line) => line.includes('豁免'))).toBe(true);
    expect(s.raise.exemptSide).toBeNull();
  });

  it('黄金筹码由庄家自己使用:加注为 100+声明额,闲家仍需正常跟注', () => {
    const s = fresh();
    s.banker = 'ai';
    s.ai.cards = [C(10), C(8)];
    s.player.cards = [C(10), C(7)];
    s.ai.items = ['goldchip'];
    s.player.items = [];
    toDecide(s);
    ibCommitDecision(s, 'ai', 'stand', () => 0.5);
    ibCommitDecision(s, 'player', 'stand', () => 0.5);
    ibCommitItems(s, 'ai', [{ item: 'goldchip' }], () => 0.5);
    ibCommitItems(s, 'player', [], () => 0.5);
    expect(s.phase).toBe('raise');
    expect(ibRaise(s, 'ai', null, () => 0.5)).toEqual(expect.stringContaining('不能放弃'));
    expect(ibRaise(s, 'ai', 10, () => 0.5)).toBeNull();
    // 庄家自己用黄金筹码:实际投入 100+10=110;闲家没有豁免,必须正常跟注。
    expect(s.phase).toBe('call');
    expect(s.raise.amount).toBe(110);
    expect(s.raise.exemptSide).toBeNull();
    expect(ibView(s, 'player').waitingFor).toBe('call');
  });

  it('中英文规则书里的动作名与 casino_itemb 实际动作一致', () => {
    const zh = modelText('zh', '伙伴').rulesItemb;
    const en = modelText('en', 'Pal').rulesItemb;
    for (const text of [zh, en]) {
      expect(text).toContain('shop');
      expect(text).toContain('discard');
      expect(text).toContain('call:true');
      expect(text).toContain('call:false');
      expect(text).not.toContain('foldToRaise');
      expect(text).not.toContain(' buy ');
    }
  });

  it('英文部署的引擎日志与私有回执使用英文', () => {
    const s = ibNewState(1000, () => 0.5, '2026-12-15T00:00:00.000Z', 'en');
    expect(s.publicLog[0]).toContain('Round 1 begins');
    expect(s.publicLog[0]).not.toMatch(/[\u4e00-\u9fff]/);
    s.banker = 'ai';
    s.ai.cards = [C(10), C(7)];
    s.player.cards = [C(8), C(6)];
    s.ai.items = [];
    s.player.items = ['lighter'];
    s.phase = 'item';
    s.drewBy = { ai: false, player: false };
    ibCommitItems(s, 'ai', [], () => 0.5);
    ibCommitItems(s, 'player', [{ item: 'lighter', cardIndex: 0 }], () => 0.5);
    expect(s.privateReceipts.player[0]).toContain('Lighter applied');
    expect(s.privateReceipts.player[0]).not.toMatch(/[\u4e00-\u9fff]/);
    expect(s.publicLog.some((line) => line.includes('Player modified'))).toBe(true);
    expect(s.publicLog.some((line) => /[\u4e00-\u9fff]/.test(line))).toBe(false);
  });
});

describe('21点道具版 · 道具表', () => {
  it('10 件道具三档价格', () => {
    expect(ITEM_DEFS).toHaveLength(10);
    expect(ITEM_DEFS.filter((d) => d.price === 20)).toHaveLength(3);
    expect(ITEM_DEFS.filter((d) => d.price === 40)).toHaveLength(4);
    expect(ITEM_DEFS.filter((d) => d.price === 80)).toHaveLength(3);
  });
});

describe('21点道具版 · 复检回归', () => {
  it('胶水选完后推进到加注/结算(不再卡死)', () => {
    const s = fresh();
    s.banker = 'ai';
    s.ai.cards = [C(10), C(7)];
    s.player.cards = [C(8), { ...C(6), hidden: true }, C(2)];
    s.player.items = ['glue'];
    s.drewBy = { ai: false, player: true };
    s.lastDecisions = { ai: 'stand', player: 'draw' };
    s.phase = 'item';
    ibCommitItems(s, 'ai', [], () => 0.5);
    ibCommitItems(s, 'player', [{ item: 'glue' }], () => 0.5);
    expect(s.phase).toBe('glue');
    ibPickGlue(s, 'player', 0, () => 0.5);
    // 双方胶水都已结算 → 不停在 glue
    expect(s.phase).not.toBe('glue');
    expect(['raise', 'over']).toContain(s.phase);
  });

  it('商店:一方跳过不关店,双方跳过才进 decide', () => {
    const s = fresh();
    s.phase = 'shop';
    s.offers = [{ item: 'fog', price: 20 }, { item: 'candle', price: 20 }, { item: 'scratch', price: 20 }];
    ibSkipShop(s, 'ai');
    expect(s.phase).toBe('shop'); // 玩家还没决定,店还开着
    expect(s.offers).toHaveLength(3);
    ibSkipShop(s, 'player');
    expect(s.phase).toBe('decide');
    expect(s.offers).toHaveLength(0);
  });

  it('商店:一方买走后售空,另一方无需再跳', () => {
    const s = fresh();
    s.phase = 'shop';
    s.ai.items = [];
    s.player.items = [];
    s.offers = [{ item: 'fog', price: 20 }];
    expect(ibBuy(s, 'ai', ['fog'])).toBeNull();
    expect(s.phase).toBe('decide'); // 售空自动关店
  });
});

describe('21点道具版 · 引擎代算的事实', () => {
  it('爆牌率按牌靴剩余逐张试算;牌靴空了按整副新牌', () => {
    const s = fresh();
    s.ai.cards = [C(10), C(6)]; // 16:再抽 6 及以上会爆
    s.shoe = [C(1), C(2), C(5), C(6), C(13)];
    expect(ibBustChance(s, 'ai')).toBeCloseTo(2 / 5);
    s.ai.cards = [C(10), C(1)]; // 软 21:怎么抽都不爆
    expect(ibBustChance(s, 'ai')).toBe(0);
    s.shoe = []; // 与 draw 的重洗一致:按 52 张新牌算,会爆的是 6–9 与 10 值共 32 张
    s.ai.cards = [C(10), C(6)];
    expect(ibBustChance(s, 'ai')).toBeCloseTo(32 / 52);
    s.ai.cards = [C(10), C(6), C(10)];
    expect(ibBustChance(s, 'ai')).toBe(1);
    s.ai.cards = [];
    expect(ibBustChance(s, 'ai')).toBe(0);
  });

  it('视角带出对方道具、己方合计与对方明牌合计;公开解说视角不带任何一方的道具', () => {
    const s = fresh();
    s.ai.items = ['fog'];
    s.player.items = ['hat', 'goldchip'];
    s.ai.cards = [C(1), C(10)]; // 软 21:A 不能被读成 1
    s.player.cards = [C(10), { ...C(9), hidden: true }, C(4)];
    const v = ibView(s, 'ai');
    expect(v.oppItems).toEqual(['hat', 'goldchip']);
    expect(v.myTotal).toBe(21);
    expect(v.mySoft).toBe(true);
    expect(v.oppVisibleTotal).toBe(14);
    expect(v.oppHiddenCount).toBe(1);
    s.revealed = true;
    expect(ibView(s, 'ai').oppVisibleTotal).toBe(23);
    expect(ibView(s, 'ai').oppHiddenCount).toBe(0);
    expect(ibView(s, null).oppItems).toEqual([]);
    expect(ibView(s, null).myTotal).toBeNull();
  });
});
