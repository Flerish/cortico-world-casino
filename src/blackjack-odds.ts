/**
 * 21 点「胜率 / 爆牌率」参考:只按玩家看得到的牌(自己的牌 + 庄家明牌)算,未见牌 = 一副新牌去掉这些。
 * - 停牌胜率:庄家按本桌规则(不足 17 补、软 17 停或补看配置)把暗牌与后续补牌从未见牌里随机抽,
 *   打到停或爆后的终局分布;庄家明牌为 A 或 10 时按「已经查过不是黑杰克」条件化(和实际轮到自己行动一致)。
 * - 再要一张爆牌概率:未见牌里让当前手立刻超过 21 的比例。
 * 只陈述这些假设下的数字,不替玩家决定要不要牌。
 */
import { handValue, type Card } from './cards.ts';

export interface BlackjackOdds {
  /** 现在停牌的胜率(0–1)。 */
  standWin: number;
  /** 平局率(0–1)。 */
  standPush: number;
  /** 输的概率(0–1)。 */
  standLose: number;
  /** 再要一张立刻爆牌的概率(0–1)。 */
  bustNext: number;
}

export interface BlackjackOddsInput {
  /** 当前这手牌(2 张以上)。 */
  playerCards: readonly Card[];
  /** 玩家此刻看得到的全部牌:自己所有手牌(含分牌的另一手)+ 庄家明牌。 */
  visibleCards: readonly Card[];
  /** 庄家明牌 rank(1=A,11–13 = 10 值)。 */
  dealerUpcardRank: number;
  /** 庄家软 17 是否补牌(H17);false = S17。 */
  hitsSoft17: boolean;
}

interface HandState {
  total: number;
  soft: boolean;
}

/** 点数类:0=A, 1 留空(与 blackjack-strategy 的槽位口径一致), 2–9, 10=10 值。 */
const rankSlot = (rank: number): number => (rank === 1 ? 0 : rank >= 10 ? 10 : rank);
const CLASSES = [0, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const FRESH: readonly number[] = [4, 0, 4, 4, 4, 4, 4, 4, 4, 4, 16];
const POW17 = Array.from({ length: 11 }, (_, i) => 17 ** i);

const ZERO: HandState = { total: 0, soft: false };

/** 往手上加一张点数类;A 先按 11 记,会爆则改记 1(与 cards.ts 的 handValue 一致)。 */
function addCard(hand: HandState, slot: number): HandState {
  if (hand.soft) {
    const total = hand.total + (slot === 0 ? 1 : slot);
    return total > 21 ? { total: total - 10, soft: false } : { total, soft: true };
  }
  if (slot === 0) return hand.total + 11 <= 21 ? { total: hand.total + 11, soft: true } : { total: hand.total + 1, soft: false };
  return { total: hand.total + slot, soft: false };
}

function countsKey(counts: readonly number[]): number {
  let k = 0;
  for (let i = 10; i >= 0; i--) k = k * 17 + counts[i]!;
  return k;
}

/** 庄家从明牌开始补到停/爆的终局分布:下标 0–4 = 17–21, 5 = 爆牌。counts 是未见牌(已扣明牌)。 */
function dealerDistribution(inputCounts: readonly number[], upSlot: number, hitsSoft17: boolean): number[] {
  const counts = inputCounts.slice();
  const memo = new Map<number, number[]>();
  const walk = (hand: HandState): number[] => {
    if (hand.total > 21) return [0, 0, 0, 0, 0, 1];
    const stops = hand.total >= 17 && !(hitsSoft17 && hand.total === 17 && hand.soft);
    if (stops) {
      const out = [0, 0, 0, 0, 0, 0];
      out[hand.total - 17] = 1;
      return out;
    }
    const key = countsKey(counts) * 64 + hand.total * 2 + (hand.soft ? 1 : 0);
    const cached = memo.get(key);
    if (cached) return cached;
    let n = 0;
    for (const c of CLASSES) n += counts[c]!;
    const out = [0, 0, 0, 0, 0, 0];
    if (n === 0) {
      // 牌不够补:按停手时的点数处理(极端残局兜底,正常单副牌不会走到)。
      if (hand.total >= 17) out[hand.total - 17] = 1;
      else out[5] = 1;
      return out;
    }
    for (const c of CLASSES) {
      const count = counts[c]!;
      if (!count) continue;
      counts[c] = count - 1;
      const sub = walk(addCard(hand, c));
      counts[c] = count;
      const weight = count / n;
      for (let i = 0; i < 6; i++) out[i]! += weight * sub[i]!;
    }
    memo.set(key, out);
    return out;
  };

  const upHand = addCard(ZERO, upSlot);
  // 明牌 A 时玩家行动前庄家已查过黑杰克:暗牌不可能是 10 值;明牌 10 值时暗牌不可能是 A。
  const banned = upSlot === 0 ? 10 : upSlot === 10 ? 0 : -1;
  let n = 0;
  for (const c of CLASSES) if (c !== banned) n += counts[c]!;
  const out = [0, 0, 0, 0, 0, 0];
  if (n === 0) return out;
  for (const c of CLASSES) {
    if (c === banned) continue;
    const count = counts[c]!;
    if (!count) continue;
    counts[c] = count - 1;
    const sub = walk(addCard(upHand, c));
    counts[c] = count;
    const weight = count / n;
    for (let i = 0; i < 6; i++) out[i]! += weight * sub[i]!;
  }
  return out;
}

/** 同一副未见牌 + 明牌 + 桌规的庄家终局分布缓存(牌局中的重复查询直接复用)。 */
const distCache = new Map<string, number[]>();

function cachedDistribution(counts: readonly number[], upSlot: number, hitsSoft17: boolean): number[] {
  const key = `${hitsSoft17 ? 1 : 0}|${upSlot}|${countsKey(counts)}`;
  const cached = distCache.get(key);
  if (cached) return cached;
  const dist = dealerDistribution(counts, upSlot, hitsSoft17);
  if (distCache.size > 400) distCache.clear();
  distCache.set(key, dist);
  return dist;
}

/** 正常单副牌;输入不合法(牌数不够、明牌非法或看得见的牌超过整副牌)返回 null。 */
export function blackjackOdds(input: BlackjackOddsInput): BlackjackOdds | null {
  if (input.playerCards.length < 2) return null;
  if (!Number.isInteger(input.dealerUpcardRank) || input.dealerUpcardRank < 1 || input.dealerUpcardRank > 13) return null;
  const upSlot = rankSlot(input.dealerUpcardRank);
  const counts = FRESH.slice();
  for (const card of input.visibleCards) {
    if (!Number.isInteger(card.rank) || card.rank < 1 || card.rank > 13 || !Number.isInteger(card.suit) || card.suit < 0 || card.suit > 3) return null;
    const slot = rankSlot(card.rank);
    if (slot === 1 || counts[slot]! <= 0) return null;
    counts[slot]!--;
  }
  const value = handValue(input.playerCards);
  const hand: HandState = { total: value.total, soft: value.soft };

  let remaining = 0;
  let bustCount = 0;
  for (const c of CLASSES) {
    const count = counts[c]!;
    if (!count) continue;
    remaining += count;
    if (addCard(hand, c).total > 21) bustCount += count;
  }
  const bustNext = remaining > 0 ? bustCount / remaining : 0;

  const dist = cachedDistribution(counts, upSlot, input.hitsSoft17);
  let standWin = 0;
  let standPush = 0;
  if (value.total <= 21) {
    standWin = dist[5]!; // 庄家爆牌
    for (let t = 17; t <= 21; t++) {
      const p = dist[t - 17]!;
      if (t < value.total) standWin += p;
      else if (t === value.total) standPush += p;
    }
  }
  const total = standWin + standPush;
  if (total > 1) {
    standWin /= total;
    standPush /= total;
  }
  const clamp = (x: number): number => Math.min(1, Math.max(0, x));
  standWin = clamp(standWin);
  standPush = clamp(standPush);
  return {
    standWin,
    standPush,
    standLose: clamp(1 - standWin - standPush),
    bustNext: clamp(bustNext),
  };
}
