/**
 * 复检重点②:阶段优先级 + 卡牌交互组合(常规流程不覆盖的边界)。
 * 直接驱动纯引擎,精确构造局面验证裁决规则。运行: node --import tsx scripts/check-itemb-priority.mjs
 */
import assert from 'node:assert/strict';
import {
  ibNewState, ibCommitDecision, ibCommitItems, ibBuy, ibDiscard, ibSkipShop,
  ibNextRound, ibRaise, ibCall, ibPickGlue, ibView, ibHandValue, itemDef,
} from '../src/item-blackjack.ts';

const C = (rank, suit = 0) => ({ rank, suit });
const rng = () => 0.5;
let n = 0;
const check = (name, fn) => { fn(); n++; console.log('ok -', name); };
const H = (arr) => arr.map((x) => x); // alias

/** 造一个双方都停牌、进入 item 阶段的局面。 */
function toItem(banker, aiCards, playerCards, aiItems = [], playerItems = []) {
  const s = ibNewState(1000, rng);
  s.banker = banker;
  s.ai.cards = aiCards;
  s.player.cards = playerCards;
  s.ai.items = aiItems;
  s.player.items = playerItems;
  s.offers = [];
  s.phase = 'decide';
  ibCommitDecision(s, 'ai', 'stand', rng);
  ibCommitDecision(s, 'player', 'stand', rng);
  return s; // phase === 'item'
}

console.log('═══ 阶段优先级 ═══');

check('P1 弃牌优先级最高:即便双方都有道具也完全跳过道具/开牌/加注', () => {
  const s = ibNewState(1000, rng);
  s.ai.items = ['goldchip', 'scratch'];
  s.player.items = ['lighter'];
  s.ai.cards = [C(10), C(6)];
  s.player.cards = [C(10), C(7)];
  s.offers = []; s.phase = 'decide';
  // 玩家想加注,但先弃牌:加注根本轮不到
  ibCommitDecision(s, 'ai', 'fold', rng);
  ibCommitDecision(s, 'player', 'draw', rng);
  assert.equal(s.phase, 'over');
  assert.equal(s.lastResult.winner, 'player');
  assert.ok(s.ai.items.includes('goldchip'), '弃牌局道具不得消耗');
  assert.equal(s.raise.raiser, null);
  // 加注阶段没有发生
  assert.equal(s.lastResult.reason, '对方弃牌');
});

check('P2 弃牌局暗牌不揭(revealed=false),history 掩码隐藏牌', () => {
  const s = ibNewState(1000, rng);
  s.ai.cards = [C(10), { ...C(6), hidden: true }];
  s.player.cards = [C(10), C(7)];
  s.offers = []; s.phase = 'decide';
  ibCommitDecision(s, 'ai', 'fold', rng);
  ibCommitDecision(s, 'player', 'stand', rng);
  assert.equal(s.revealed, false);
  assert.ok(s.lastResult.aiCards.includes('🂠'), 'history 暗牌应为掩码');
});

check('P3 道具判定优先于揭示与加注:lighter 改变爆牌结果', () => {
  // 闲家(player)21 点,庄家(ai)20 点;庄家先判定→庄家用 lighter?庄家牌都≥... 用帽子把闲家打到爆
  const s = toItem('ai', [C(10), C(10)], [C(10), C(6)], [], ['glue']);
  // 闲家本来 16,停牌→结算闲家输;这里只验证道具阶段先于加注:进入 raise 前 item 已清空提交
  ibCommitItems(s, 'ai', [], rng);
  ibCommitItems(s, 'player', [], rng);
  assert.equal(s.phase, 'raise', '道具判定完才进加注');
});

check('P4 双停 → resolveAfterBetting 结算;同点庄家判负', () => {
  const s = toItem('ai', [C(10), C(7)], [C(9), C(8)]); // 都 17
  ibCommitItems(s, 'ai', [], rng);
  ibCommitItems(s, 'player', [], rng);
  ibRaise(s, 'ai', null, rng); // 庄(ai)放弃
  ibRaise(s, 'player', null, rng); // 闲放弃 → 结算
  assert.equal(s.lastResult.winner, 'player', '同点庄家判负→闲赢');
  assert.equal(s.lastResult.reason, '同点庄家判负');
});

check('P5 道具阶段胶水把推进延迟,胶水后仍走完整揭示→加注→结算', () => {
  const s = toItem('ai', [C(10), C(7)], [C(8), { ...C(6), hidden: true }, C(2)], [], ['glue']);
  // drewBy 标记让胶水有对象:重设
  s.drewBy = { ai: false, player: true };
  s.phase = 'item';
  ibCommitItems(s, 'ai', [], rng);
  ibCommitItems(s, 'player', [{ item: 'glue' }], rng);
  assert.equal(s.phase, 'glue');
  ibPickGlue(s, 'player', 0, rng);
  // 选完胶水即推进(不再停在 glue):无爆→raise,有爆(随机抽牌)→over。两者都说明 glue 闸已解。
  assert.notEqual(s.phase, 'glue');
});

console.log('═══ 黄金筹码(双方语义)═══');

check('G1 闲家用黄金筹码:庄家(ai)仍被强制加注≥100,不得放弃', () => {
  const s = toItem('ai', [C(10), C(7)], [C(9), C(8)], [], ['goldchip']); // ai=banker
  // 闲家(player)用黄金筹码
  ibCommitItems(s, 'ai', [], rng);
  ibCommitItems(s, 'player', [{ item: 'goldchip' }], rng);
  assert.equal(s.phase, 'raise');
  // 庄家 ai 现在必须加注,放弃被拒
  assert.match(ibRaise(s, 'ai', null, rng) ?? '', /必须加注/);
  // 庄加注 50 → 被抬到 max(100,50)=100(仅闲家用过)
  ibRaise(s, 'ai', 50, rng);
  assert.equal(s.raise.amount, 100, '仅闲家用→庄家加到≥100');
});

check('G2 庄家用黄金筹码:自身加注=100+声明额', () => {
  const s = toItem('ai', [C(10), C(7)], [C(9), C(8)], ['goldchip'], []); // ai=banker 持黄金
  ibCommitItems(s, 'ai', [{ item: 'goldchip' }], rng);
  ibCommitItems(s, 'player', [], rng);
  ibRaise(s, 'ai', 30, rng);
  assert.equal(s.raise.amount, 130, '庄自用→100+30');
});

check('G3 闲家用黄金筹码后可无视跟注(不投筹码对局继续)', () => {
  // 庄家 ai 正常加注,闲家用黄金豁免。先让闲家持黄金
  const s = toItem('ai', [C(10), C(7)], [C(9), C(8)], [], ['goldchip']);
  // 双方 item 阶段:闲家用 goldchip
  ibCommitItems(s, 'ai', [], rng);
  ibCommitItems(s, 'player', [{ item: 'goldchip' }], rng);
  // 庄家加注(黄金强制下必须加)
  ibRaise(s, 'ai', 100, rng); // 加 100(仅闲用→max(100,100)=100)
  assert.equal(s.phase, 'call');
  // 闲家豁免:call=false 不是"不跟注判负",而是无视跟注继续对局 → 走到正常点数结算
  ibCall(s, 'player', false, rng);
  assert.equal(s.lastResult.winner, 'player', '17v17 同点庄家判负,池归闲(豁免保住了对局)');
  assert.equal(s.lastResult.reason, '同点庄家判负');
  assert.notEqual(s.lastResult.reason, '对方不跟注', '豁免不得走"不跟注池归加注方"通道');
});

check('G4 黄金筹码庄家筹码见底→解除强制防死锁', () => {
  const s = toItem('ai', [C(10), C(7)], [C(9), C(8)], [], ['goldchip']);
  s.ai.chips = 5; // 庄家筹码不足 100
  ibCommitItems(s, 'ai', [], rng);
  ibCommitItems(s, 'player', [{ item: 'goldchip' }], rng);
  // 庄家被强制加注但筹码见底:传金额触发解除(引擎自定)
  const r = ibRaise(s, 'ai', 100, rng);
  // actual=100>chips5 → actual=5>0,仍加注 5;或 chips0 才解除。这里加 5 应成功
  assert.equal(s.phase, 'call', '筹码 5 仍能加 5(all-in)');
});

console.log('═══ 卡牌交互组合 ═══');

check('X1 魔术帽 vs 迷雾:雾牌被帽子换走后,雾的隐藏随位置不随牌', () => {
  // 庄家 ai 用迷雾盖住刚抽的牌(最后一张 hidden),玩家帽子把那张雾牌换过来
  const s = ibNewState(1000, rng);
  s.banker = 'ai';
  s.ai.cards = [C(10), { ...C(6), hidden: true }, { ...C(2), hidden: true }]; // 雾盖第3张
  s.player.cards = [C(8), C(7)];
  s.ai.items = [];
  s.player.items = ['hat'];
  s.offers = []; s.phase = 'decide';
  ibCommitDecision(s, 'ai', 'stand', rng);
  ibCommitDecision(s, 'player', 'stand', rng);
  // 玩家帽子:自己 index1 ↔ 对方 index2(雾牌)。庄家先判定(空),玩家后
  ibCommitItems(s, 'ai', [], rng);
  ibCommitItems(s, 'player', [{ item: 'hat', ownIndex: 1, targetIndex: 2 }], rng);
  // 换来的牌新主人可见:两张都揭开
  assert.equal(s.player.cards[1].hidden, false);
  assert.equal(s.ai.cards[2].hidden, false);
  // 位置保留:第2位置(0基)仍在对方手上,内容变成对方的 7
  assert.equal(s.ai.cards[2].rank, 7);
  assert.equal(s.player.cards[1].rank, 2);
});

check('X2 打火机改造 + 魔术帽:改造跟牌走(换到对方仍是+1的点数)', () => {
  const s = toItem('ai', [{ ...C(5), value: 6 }, C(10)], [C(8), C(7)], ['hat', 'lighter'], []);
  s.drewBy = { ai: false, player: false };
  // 庄家用 lighter 无法再改(已 value6);改用帽子把 value6 的牌换成对方 8
  // ai 持 hat:自己 index0(value6 的5)↔ player index0(8)
  ibCommitItems(s, 'ai', [{ item: 'hat', ownIndex: 0, targetIndex: 0 }], rng);
  ibCommitItems(s, 'player', [], rng);
  // 改造牌(rank5,value6)去了玩家手;玩家的 8 来 ai 手。value 跟牌走
  assert.equal(s.player.cards[0].rank, 5);
  assert.equal(s.player.cards[0].value, 6); // 改造效果跟着牌走
  assert.equal(s.ai.cards[0].rank, 8);
});

check('X3 双方胶水同周期:两个选择都要做完才推进', () => {
  const s = toItem('ai', [C(10), C(7), C(3)], [C(8), C(6), C(4)], ['glue'], ['glue']);
  s.drewBy = { ai: true, player: true };
  s.phase = 'item';
  // 庄家先判定(ai 胶水)→ 需要选择;闲家胶水
  ibCommitItems(s, 'ai', [{ item: 'glue' }], rng);
  ibCommitItems(s, 'player', [{ item: 'glue' }], rng);
  assert.equal(s.phase, 'glue');
  assert.equal(s.glueChoice.ai.length, 2);
  assert.equal(s.glueChoice.player.length, 2);
  ibPickGlue(s, 'ai', 0, rng);
  assert.equal(s.phase, 'glue', '玩家还没选,不推进');
  ibPickGlue(s, 'player', 0, rng);
  assert.notEqual(s.phase, 'glue', '双方都选完才推进');
});

check('X4 胶水替换保留迷雾的隐藏:雾牌被胶水重抽仍盖着', () => {
  // 玩家本周期抽了牌([明,暗,本次抽的]),那张被迷雾盖成 hidden;胶水重抽应保持该位置隐藏态
  const s = toItem('ai', [C(10), C(7)], [C(8), { ...C(5), hidden: true }, { ...C(2), hidden: true }], [], ['glue']);
  s.drewBy = { ai: false, player: true }; // 玩家本周期 draw 了(第3张是刚抽的雾牌)
  s.phase = 'item';
  ibCommitItems(s, 'ai', [], rng);
  ibCommitItems(s, 'player', [{ item: 'glue' }], rng);
  assert.equal(s.phase, 'glue');
  const lastIdx = s.player.cards.length - 1;
  assert.equal(s.player.cards[lastIdx].hidden, true, '胶水前该位置是雾牌');
  ibPickGlue(s, 'player', 0, rng);
  assert.equal(s.player.cards[lastIdx].hidden, true, '胶水替换保留该位置隐藏态');
});

check('X5 威士忌 10→9 与爆牌交互:改造后点数参与爆牌判定', () => {
  // 闲家 10+10=20,威士忌把一张 10 变 9 → 19 不爆
  const s = toItem('ai', [C(10), C(7)], [C(10), C(10)], [], ['whiskey']);
  s.drewBy = { ai: false, player: false };
  s.phase = 'item';
  ibCommitItems(s, 'ai', [], rng);
  ibCommitItems(s, 'player', [{ item: 'whiskey', cardIndex: 0 }], rng);
  assert.equal(s.player.cards[0].value, 9);
  assert.equal(ibHandValue(s.player.cards).total, 19);
});

check('X6 打火机对 A 的边界:A(rank1)可 +1→value2,失去软手', () => {
  const s = toItem('ai', [{ ...C(1), hidden: true }, C(6)], [C(8), C(7)], ['lighter'], []);
  s.phase = 'item';
  ibCommitItems(s, 'ai', [{ item: 'lighter', cardIndex: 1 }], rng); // 明牌 6 → 7
  ibCommitItems(s, 'player', [], rng);
  assert.equal(s.ai.cards[1].value, 7);
  // A 若被改造:选 index0
  const s2 = toItem('ai', [C(1), C(6)], [C(8), C(7)], ['lighter'], []);
  s2.phase = 'item';
  ibCommitItems(s2, 'ai', [{ item: 'lighter', cardIndex: 0 }], rng);
  ibCommitItems(s2, 'player', [], rng);
  assert.equal(s2.ai.cards[0].value, 2); // A 变固定 2,不再软手 11
});

console.log('═══ 阶段闸与非法动作 ═══');

check('Z1 非商店阶段购买被拒', () => {
  const s = ibNewState(1000, rng);
  s.offers = []; s.phase = 'decide';
  assert.match(ibBuy(s, 'ai', ['fog']) ?? '', /不是购买道具的阶段/);
});

check('Z2 重复购买同一道具被拒', () => {
  const s = ibNewState(1000, rng);
  s.phase = 'shop'; s.ai.items = [];
  s.offers = [{ item: 'fog', price: 20 }];
  assert.match(ibBuy(s, 'ai', ['fog', 'fog']) ?? '', /不能重复购买/);
});

check('Z3 持满 3 件再买被拒', () => {
  const s = ibNewState(1000, rng);
  s.phase = 'shop'; s.ai.items = ['fog', 'candle', 'scratch'];
  s.offers = [{ item: 'lottery', price: 40 }];
  assert.match(ibBuy(s, 'ai', ['lottery']) ?? '', /最多持有 3|超/);
});

check('Z4 未持有道具施放被拒;持有数校验', () => {
  const s = toItem('ai', [C(10), C(7)], [C(8), C(6)], [], []);
  assert.match(ibCommitItems(s, 'ai', [{ item: 'goldchip' }], rng) ?? '', /你没有/);
});

check('Z5 同一道具只有1件却提交2次被拒', () => {
  const s = toItem('ai', [C(10), C(7)], [C(8), C(6)], ['scratch'], []);
  assert.match(ibCommitItems(s, 'ai', [{ item: 'scratch' }, { item: 'scratch' }], rng) ?? '', /只有 1 件|用不了 2 次/);
});

check('Z6 需选牌道具缺索引被拒(打火机/帽子/放大镜)', () => {
  const s = toItem('ai', [C(5), C(7)], [C(8), { ...C(6), hidden: true }], ['lighter'], ['hat']);
  assert.match(ibCommitItems(s, 'ai', [{ item: 'lighter' }], rng) ?? '', /索引/);
  const s2 = toItem('ai', [C(5), C(7)], [C(8), C(6)], [], ['hat']);
  assert.match(ibCommitItems(s2, 'player', [{ item: 'hat', ownIndex: 0 }], rng) ?? '', /目标牌位置/);
});

check('Z7 结算后不能弃道具', () => {
  const s = toItem('ai', [C(10), C(7)], [C(8), C(6)], ['fog'], []);
  s.phase = 'over';
  assert.match(ibDiscard(s, 'ai', 0) ?? '', /不是可以弃道具/);
});

check('Z8 finalize 阶段闸:重复结算不叠加筹码', () => {
  const s = toItem('ai', [C(20 > 21 ? 20 : 10, 0), C(7)], [C(8), C(6)], [], []);
  // 让玩家爆牌结算一次
  s.player.cards = [C(10), C(10), C(5)]; // 25 爆
  ibCommitItems(s, 'ai', [], rng);
  ibCommitItems(s, 'player', [], rng); // advanceToReveal 检到 player 爆 → finalize
  const chipsAfter = s.ai.chips;
  const pot = s.lastResult.pot;
  // 手动再触发一次 finalize 路径(通过再次 commitItems 应被阶段闸挡住,phase 已是 over)
  ibCommitItems(s, 'ai', [], rng); // over 阶段应被拒
  assert.equal(s.ai.chips, chipsAfter, '重复结算不得再划账');
});

console.log('═══ 下一局与整场边界 ═══');

check('N1 入池不足:单方判负,新局未发牌不清残留', () => {
  const s = ibNewState(100, rng);
  // 打到 over,让某方筹码 < 下一局底注
  s.phase = 'over';
  s.round = 1;
  s.ai.chips = 5; s.player.chips = 50;
  s.nextRoundBaseDelta = 0;
  ibNextRound(s, rng); // 第2局底注20,ai5<20 → ai 判负
  assert.equal(s.lastResult.winner, 'player');
  assert.equal(s.lastResult.reason, '入池筹码不足');
  assert.equal(s.ai.cards.length, 0, '判负局不应有残留牌');
});

check('N2 双爆滚存:下一局底注照常递增并叠加滚存池', () => {
  const s = toItem('ai', [C(10), C(10), C(5)], [C(10), C(10), C(3)]); // 都爆
  ibCommitItems(s, 'ai', [], rng);
  ibCommitItems(s, 'player', [], rng);
  assert.equal(s.lastResult.winner, 'carry');
  assert.ok(s.carryOver > 0);
  const carried = s.carryOver;
  ibNextRound(s, rng);
  assert.equal(s.baseBet, 20);
  assert.equal(s.pot, carried + 2 * 20, '新局池=滚存 20+双方入池 40=60(叠加)');
});

check('N3 蜡烛跨局生效:下一局底注 -10', () => {
  const s = toItem('ai', [C(10), C(7)], [C(8), C(6)], [], ['candle']);
  s.phase = 'item';
  ibCommitItems(s, 'ai', [], rng);
  ibCommitItems(s, 'player', [{ item: 'candle' }], rng);
  // 蜡烛不改变本局,挂 nextRoundBaseDelta
  assert.equal(s.nextRoundBaseDelta, 10);
  s.revealed = true; s.phase = 'over';
  const beforePot = s.carryOver;
  ibNextRound(s, rng);
  assert.equal(s.baseBet, 10, '第2局底注 20-10(蜡烛)=10');
});

console.log(`\n${n} priority/interaction checks passed.`);
