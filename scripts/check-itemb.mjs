/** 道具版引擎的轻量断言检查(vitest 在本机 worker 被 SIGTERM 时的兜底)。 */
import assert from 'node:assert/strict';
import {
  ibNewState, ibCommitDecision, ibCommitItems, ibPickGlue, ibBuy, ibNextRound,
  ibRaise, ibCall, ibView, ibHandValue, ibModifiable, ITEM_DEFS,
} from '../src/item-blackjack.ts';

const C = (rank, suit = 0) => ({ rank, suit });
const rng = () => 0.5;
const fresh = () => ibNewState(1000, rng);
let n = 0;
const check = (name, fn) => { fn(); n++; console.log('ok -', name); };

check('计点:A 软手 / 改造 / 改造边界', () => {
  assert.equal(ibHandValue([C(1), C(6)]).total, 17);
  assert.equal(ibHandValue([C(1), C(6)]).soft, true);
  assert.equal(ibHandValue([C(10), C(12)]).total, 20);
  assert.equal(ibModifiable(C(10), 'lighter'), false);
  assert.equal(ibModifiable(C(10), 'whiskey'), true);
  assert.equal(ibModifiable(C(13), 'whiskey'), false);
});

check('弃牌优先级最高:不开牌不用道具、池归对方', () => {
  const s = fresh();
  const pot = s.pot;
  s.ai.items = ['fog'];
  ibCommitDecision(s, 'ai', 'fold', rng);
  ibCommitDecision(s, 'player', 'stand', rng);
  assert.equal(s.phase, 'over');
  assert.equal(s.lastResult.winner, 'player');
  assert.equal(s.lastResult.pot, pot);
  assert.ok(s.ai.items.includes('fog'));
});

check('同点庄家判负', () => {
  const s = fresh();
  s.ai.cards = [C(8), { ...C(9), hidden: true }];
  s.player.cards = [C(7), { ...C(10), hidden: true }];
  s.offers = []; s.phase = 'decide';
  ibCommitDecision(s, 'ai', 'stand', rng);
  ibCommitDecision(s, 'player', 'stand', rng);
  ibCommitItems(s, 'ai', [], rng);
  ibCommitItems(s, 'player', [], rng);
  assert.equal(s.phase, 'raise');
  ibRaise(s, s.banker, null, rng);
  ibRaise(s, s.banker === 'ai' ? 'player' : 'ai', null, rng);
  assert.equal(s.lastResult.winner, s.banker === 'ai' ? 'player' : 'ai');
  assert.equal(s.lastResult.reason, '同点庄家判负');
});

check('加注上限与不跟池归加注方', () => {
  const s = fresh();
  s.ai.cards = [C(10), { ...C(7), hidden: true }];
  s.player.cards = [C(10), { ...C(6), hidden: true }];
  s.offers = []; s.phase = 'decide';
  ibCommitDecision(s, 'ai', 'stand', rng);
  ibCommitDecision(s, 'player', 'stand', rng);
  ibCommitItems(s, 'ai', [], rng);
  ibCommitItems(s, 'player', [], rng);
  assert.match(ibRaise(s, s.banker, 999, rng) ?? '', /加注额要在/);
  ibRaise(s, s.banker, 20, rng);
  assert.equal(s.phase, 'call');
  ibCall(s, s.banker === 'ai' ? 'player' : 'ai', false, rng);
  assert.equal(s.lastResult.winner, s.banker);
  assert.equal(s.lastResult.reason, '对方不跟注');
});

check('递增注:下一局底注 20、三张在售', () => {
  const s = fresh();
  s.phase = 'over';
  ibNextRound(s, rng);
  assert.equal(s.baseBet, 20);
  assert.equal(s.offers.length, 3);
  assert.equal(s.phase, 'shop');
});

check('购买可一次买三件', () => {
  const s = fresh();
  s.phase = 'shop';
  s.offers = [{ item: 'fog', price: 20 }, { item: 'candle', price: 20 }, { item: 'scratch', price: 20 }];
  s.ai.items = [];
  assert.equal(ibBuy(s, 'ai', ['fog', 'candle', 'scratch']), null);
  assert.equal(s.ai.items.length, 3);
  assert.equal(s.phase, 'decide');
});

check('信息红线:迷雾/暗牌对对方隐藏、终局揭开', () => {
  const s = fresh();
  s.ai.cards = [{ ...C(5), hidden: true }, C(9)];
  s.player.cards = [C(8), C(6)];
  assert.match(ibView(s, 'ai').aiCards[0].text, /5/);
  assert.equal(ibView(s, 'player').aiCards[0].text, '🂠');
  s.revealed = true;
  assert.match(ibView(s, 'player').aiCards[0].text, /5/);
});

check('放大镜结果只进私有回执', () => {
  const s = fresh();
  s.player.cards = [C(8), { ...C(9), hidden: true }];
  s.ai.cards = [C(10), C(7)];
  s.ai.items = ['magnifier'];
  s.offers = []; s.phase = 'decide';
  ibCommitDecision(s, 'ai', 'stand', rng);
  ibCommitDecision(s, 'player', 'stand', rng);
  ibCommitItems(s, 'ai', [{ item: 'magnifier', targetIndex: 1 }], rng);
  ibCommitItems(s, 'player', [], rng);
  assert.ok(ibView(s, 'ai').privateReceipts.some((x) => x.includes('放大镜')));
});

check('迷雾作用于本次抽牌(与胶水同位置)', () => {
  const s = fresh();
  s.ai.cards = [C(10), { ...C(6), hidden: true }, C(2)];
  s.player.cards = [C(8), C(7)];
  s.ai.items = ['fog'];
  s.drewBy = { ai: true, player: false };
  s.lastDecisions = { ai: 'draw', player: 'stand' };
  s.phase = 'item';
  ibCommitItems(s, 'ai', [{ item: 'fog' }], rng);
  ibCommitItems(s, 'player', [], rng);
  assert.equal(s.ai.cards[2].hidden, true);
});

check('胶水重抽两张选一(作用于本次抽牌)', () => {
  const s = fresh();
  s.banker = 'ai'; // 庄家先判定(空),玩家胶水后判定 → 留给玩家手动选
  s.ai.cards = [C(10), C(7)];
  s.player.cards = [C(8), { ...C(6), hidden: true }, C(2)];
  s.player.items = ['glue'];
  s.drewBy = { ai: false, player: true };
  s.lastDecisions = { ai: 'stand', player: 'draw' };
  s.phase = 'item';
  ibCommitItems(s, 'ai', [], rng);
  ibCommitItems(s, 'player', [{ item: 'glue' }], rng);
  assert.equal(s.phase, 'glue');
  assert.equal(s.glueChoice.player.length, 2);
  ibPickGlue(s, 'player', 0);
  assert.equal(s.glueChoice.player.length, 0);
});

check('魔术帽:按位置换、改造跟牌走、换来的暗牌双方可见', () => {
  const s = fresh();
  s.banker = 'ai';
  s.ai.cards = [{ ...C(9), value: 10 }, C(7)];
  s.player.cards = [C(8), { ...C(6), hidden: true }];
  s.ai.items = ['hat'];
  s.offers = []; s.phase = 'decide';
  ibCommitDecision(s, 'ai', 'stand', rng);
  ibCommitDecision(s, 'player', 'stand', rng);
  ibCommitItems(s, 'ai', [{ item: 'hat', ownIndex: 0, targetIndex: 1 }], rng);
  ibCommitItems(s, 'player', [], rng);
  assert.equal(s.player.cards[1].rank, 9);
  assert.equal(s.player.cards[1].value, 10);
  assert.equal(s.player.cards[1].hidden, false);
  assert.equal(s.ai.cards[0].rank, 6);
  assert.equal(s.ai.cards[0].hidden, false);
});

check('道具池 10 件三档', () => {
  assert.equal(ITEM_DEFS.length, 10);
  assert.equal(ITEM_DEFS.filter((d) => d.price === 20).length, 3);
  assert.equal(ITEM_DEFS.filter((d) => d.price === 40).length, 4);
  assert.equal(ITEM_DEFS.filter((d) => d.price === 80).length, 3);
});

console.log(`\n${n} checks passed.`);
