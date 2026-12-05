/**
 * 德州「你现在的牌」速读:成牌与听牌由引擎识别。
 * 从 7 张里挑最强 5 张、数听牌张数都是模型容易算错的活;这里只陈述视角方自己看得到的事实
 * (自己的底牌 + 公共牌),不涉及对方暗牌,也不给打法建议。
 */
import { bestPokerHand, comparePokerHands, type Card } from './cards.ts';

export interface HoldemInsight {
  /** 当前最强成牌(底牌 + 公共牌)。playsBoard = 最强成牌与公共牌自身相同(只在河牌圈可能):底牌没起作用,对手也有同样的牌。翻牌前为空。 */
  made: { cat: number; keys: number[]; playsBoard: boolean } | null;
  /** 同花听牌:已有 4 张同花色,再来 1 张成同花;outs = 还能成花的牌数。 */
  flushDraw: { outs: number } | null;
  /** 顺子听牌;outs ≥ 8 记两头顺,否则记卡顺。河牌发完就没有听牌了。 */
  straightDraw: { open: boolean; outs: number } | null;
  /** 翻牌前底牌的性质。 */
  preflop: { pair: boolean; suited: boolean } | null;
}

const pokerRank = (card: Card): number => (card.rank === 1 ? 14 : card.rank);

/** 往现有点数里补一张 x 之后能否凑出顺子(A 可作 1 或 14)。 */
function completesStraight(ranks: ReadonlySet<number>, x: number): boolean {
  const have = new Set(ranks);
  have.add(x);
  if (have.has(14)) have.add(1);
  for (let low = 1; low <= 10; low++) {
    let straight = true;
    for (let r = low; r < low + 5; r++) {
      if (!have.has(r)) { straight = false; break; }
    }
    if (straight) return true;
  }
  return false;
}

export function holdemInsight(hole: readonly Card[], board: readonly Card[]): HoldemInsight {
  const cards = [...hole, ...board];
  // 只有「两张底牌 + 至少翻牌」才是能读的牌面;发牌中途等不足 5 张时什么都不报。
  const readable = hole.length === 2 && cards.length >= 5;
  const ranks = new Set(cards.map(pokerRank));
  const rankCount = new Map<number, number>();
  for (const r of cards.map(pokerRank)) rankCount.set(r, (rankCount.get(r) ?? 0) + 1);

  let made: HoldemInsight['made'] = null;
  if (readable) {
    const best = bestPokerHand(cards);
    // 翻牌/转牌圈凑满 5 张必然带上底牌,「用没用上底牌」没有意义;只有河牌圈能判断成牌是否就是公共牌。
    const playsBoard = board.length === 5 && comparePokerHands(best.rank, bestPokerHand(board).rank) === 0;
    made = { cat: best.rank.cat, keys: best.rank.keys, playsBoard };
  }
  const hasFlush = made !== null && made.cat >= 5;
  const hasStraight = made !== null && made.cat >= 4;

  let flushDraw: HoldemInsight['flushDraw'] = null;
  const suitCount = new Map<number, number>();
  for (const c of cards) suitCount.set(c.suit, (suitCount.get(c.suit) ?? 0) + 1);
  if (readable && !hasFlush && board.length < 5 && [...suitCount.values()].some((n) => n === 4)) {
    flushDraw = { outs: 9 };
  }

  let straightDraw: HoldemInsight['straightDraw'] = null;
  if (readable && !hasStraight && board.length < 5) {
    let outs = 0;
    for (let x = 2; x <= 14; x++) {
      if (ranks.has(x)) continue;
      const left = 4 - (rankCount.get(x) ?? 0);
      if (left > 0 && completesStraight(ranks, x)) outs += left;
    }
    if (outs > 0) straightDraw = { open: outs >= 8, outs };
  }

  const preflop = board.length === 0 && hole.length === 2
    ? { pair: hole[0]!.rank === hole[1]!.rank, suited: hole[0]!.suit === hole[1]!.suit }
    : null;

  return { made, flushDraw, straightDraw, preflop };
}
