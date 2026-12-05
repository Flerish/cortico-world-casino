/**
 * 21 点按桌规的期望值计算:牌靴成分已知,逐张枚举、不查表不近似。
 * 用途是算出与本桌规则一致的基本策略表,写进按需规则书;只做机械计算,不替玩家下结论。
 *
 * 桌规(与 world.ts 的结算一致):单副牌;庄家不足 17 必补,软 17 停还是补由配置定;闲家先行动;
 * 两张牌时可加倍(分牌后也可以);同点对子只能分一次,分 A 各补一张即停,分牌后的 21 不算黑杰克;
 * 投降只在起手两张、没分过牌时可用(退回一半注);庄家明牌是 A 或 10 时,闲家行动前庄家已查过黑杰克。
 * 牌的花色与点数无关,牌靴按 11 个槽位计,槽位号就是点数:0=A,2–9=点数 2–9,10=10 值(10/J/Q/K);
 * 1 号槽位没有牌,留空只为让下标等于点数。
 *
 * 闲家看不到暗牌。所以续打时的每个决定,都按「暗牌是未见的牌里任意一张」加权来选,选定之后再按每一种
 * 暗牌分别计价——决策只用闲家当时真知道的信息(未见的牌里暗牌等可能,已经抽走几张之后也一样)。
 * 硬 17+、软 19+ 和 21 点直接按停牌计:这些点数上要牌、加倍只会更差,没有例外。
 *
 * 两处省略,量级都在百分位以下:从第四张牌起的续打(以及分牌后的手牌)改成按当时剩余成分的比例抽,
 * 不再逐张扣减抽走的牌(起手的停牌、加倍,连同要牌后第一张的停牌价值,都是逐张精确枚举的);
 * 分牌的两手各自独立计算,不枚举第一手后续抽走的牌怎样改变第二手面对的牌靴。
 */
import type { StrategyChart } from './blackjack-chart.ts';

export interface BlackjackRules {
  /** 庄家软 17 是否补牌(H17);false = 软 17 停(S17)。 */
  hitsSoft17: boolean;
}

/** 牌靴:按点数计的张数。调用期间会被原地增减,返回时一定复原。 */
type Shoe = number[];
interface Hand { total: number; soft: boolean }
/** 闲家的一手:点数 + 是否还是两张牌(能加倍)。 */
interface Info extends Hand { two: boolean }

/** 一副新牌按点数类的张数:4 张 A、每个点数 4 张、10 值 16 张,共 52 张。 */
const FRESH: Shoe = [4, 0, 4, 4, 4, 4, 4, 4, 4, 4, 16];
const ACE = 0;
const TEN = 10;
/** 基本策略表的列顺序:庄家明牌 A,2–9,10;也是全部有效的点数类。 */
export const UPCARDS = [0, 2, 3, 4, 5, 6, 7, 8, 9, 10];
/** 17 的幂:牌靴键按位增减用。 */
const POW17 = Array.from({ length: 11 }, (_, i) => 17 ** i);
const ZERO: Hand = { total: 0, soft: false };
const BUST: number[] = [0, 0, 0, 0, 0, 1];

const isNatural = (a: number, b: number): boolean => (a === ACE && b === TEN) || (b === ACE && a === TEN);

function size(shoe: Shoe): number {
  let n = 0;
  for (let i = 0; i < 11; i++) n += shoe[i]!;
  return n;
}

/** 牌靴的数值键(每个计数 < 17,11 位 17 进制仍在 2^53 内;再乘 256 也还在)。 */
function shoeKey(shoe: Shoe): number {
  let k = 0;
  for (let i = 10; i >= 0; i--) k = k * 17 + shoe[i]!;
  return k;
}

/** 往手上加一张;A 先按 11 记,会爆则改记 1(与 cards.ts 的 handValue 一致)。 */
function addCard(hand: Hand, i: number): Hand {
  if (hand.soft) {
    const total = hand.total + (i === ACE ? 1 : i);
    return total > 21 ? { total: total - 10, soft: false } : { total, soft: true };
  }
  if (i === ACE) return hand.total + 11 <= 21 ? { total: hand.total + 11, soft: true } : { total: hand.total + 1, soft: false };
  return { total: hand.total + i, soft: false };
}

/** 闲家停在 total(≤21)对庄家终局分布的期望,每 1 注。 */
function payoff(total: number, dist: number[]): number {
  let ev = dist[5]!; // 庄家爆牌
  for (let t = 17; t <= 21; t++) {
    if (t < total) ev += dist[t - 17]!;
    else if (t > total) ev -= dist[t - 17]!;
  }
  return ev;
}

const handKey = (hand: Hand): number => hand.total * 2 + (hand.soft ? 1 : 0);
/** 只按停牌计的手:爆牌、21 点、硬 17+、软 19+。 */
const settled = (hand: Hand): boolean => hand.total >= 21 || (hand.soft ? hand.total >= 19 : hand.total >= 17);

/** 一手牌的各动作价值,按暗牌假设分列(下标 = UPCARDS 的位置;不成立的暗牌位置为 0)。 */
interface Acts {
  hit: Float64Array;
  stand: Float64Array;
  /** 不是两张牌时为 null。 */
  double: Float64Array | null;
}

/** 「按比例抽」的终局分布缓存:键是牌靴成分 + 庄家手牌状态。 */
type RatioCache = Map<number, number[]>;

class Solver {
  /** 续打价值的缓存,键是牌靴成分 + 闲家手牌状态(同一个求解器只管一个庄家明牌)。 */
  private readonly cache = new Map<number, Acts>();
  private readonly ratioCache: RatioCache = new Map();
  /** 明牌 A 时暗牌不是 10 值、明牌 10 时暗牌不是 A:庄家已查过黑杰克,闲家只在庄家没有黑杰克时才行动。 */
  private readonly possible: boolean[];

  constructor(
    private readonly rules: BlackjackRules,
    /** 庄家明牌。 */
    private readonly up: number,
    /** 起手算起,到第几层还逐张扣减抽走的牌;更深的层按比例抽。 */
    private readonly exactDepth: number,
  ) {
    this.possible = UPCARDS.map((h) => !isNatural(up, h));
  }

  /** 庄家停在当前手牌上就定的终局分布;还没停则返回 null。 */
  private dealerStops(hand: Hand): number[] | null {
    if (hand.total > 21) return BUST;
    if (hand.total >= 17 && !(this.rules.hitsSoft17 && hand.total === 17 && hand.soft)) {
      const out = [0, 0, 0, 0, 0, 0];
      out[hand.total - 17] = 1;
      return out;
    }
    return null;
  }

  /** 庄家从当前手牌打到停的终局分布,逐张精确扣减:下标 0–4 = 17–21,5 = 爆牌。key = 当前牌靴的数值键。 */
  private dealer(shoe: Shoe, hand: Hand, key: number, memo: Map<number, number[]>): number[] {
    const stops = this.dealerStops(hand);
    if (stops) return stops;
    const k = key * 64 + handKey(hand);
    const cached = memo.get(k);
    if (cached) return cached;
    const out = [0, 0, 0, 0, 0, 0];
    const n = size(shoe);
    for (const i of UPCARDS) {
      const count = shoe[i]!;
      if (!count) continue;
      shoe[i] = count - 1;
      const sub = this.dealer(shoe, addCard(hand, i), key - POW17[i]!, memo);
      shoe[i] = count;
      const weight = count / n;
      for (let j = 0; j < 6; j++) out[j]! += weight * sub[j]!;
    }
    memo.set(k, out);
    return out;
  }

  /**
   * 同上,但庄家按这副牌靴的比例抽、自己抽走的牌不扣减(抽牌概率不随抽走的牌变,所以同一副牌靴
   * 只按手牌状态算一次)。
   */
  private dealerByRatio(hand: Hand, shoe: Shoe, key: number): number[] {
    const stops = this.dealerStops(hand);
    if (stops) return stops;
    const k = key * 64 + handKey(hand);
    const cached = this.ratioCache.get(k);
    if (cached) return cached;
    const out = [0, 0, 0, 0, 0, 0];
    const n = size(shoe);
    for (const i of UPCARDS) {
      const count = shoe[i]!;
      if (!count) continue;
      const sub = this.dealerByRatio(addCard(hand, i), shoe, key);
      const weight = count / n;
      for (let j = 0; j < 6; j++) out[j]! += weight * sub[j]!;
    }
    this.ratioCache.set(k, out);
    return out;
  }

  /**
   * 未见的牌是 shoe(含暗牌)时,闲家手牌 info 的各动作价值;depth = 这是起手之后第几次续打。
   * 暗牌 = h 的那一格:停牌直接对庄家终局结算;要牌看抽到每张之后的续打价值(那时不再能加倍);
   * 加倍是只抽一张然后停,复用同一张抽到之后的停牌价值。
   * 逐张扣减的层:暗牌按假设从牌靴拿走、抽走的牌也拿走,下一层拿到的未见的牌 = 当前未见的牌 − 刚抽的那张
   * (暗牌那一张又回到未见的牌里,由下一层按它自己的假设处理)。按比例抽的层:牌靴原样不动。
   */
  private acts(info: Info, shoe: Shoe, depth: number): Acts {
    const ratio = depth > this.exactDepth;
    const key = shoeKey(shoe) * 256 + (ratio ? 128 : 0) + info.total * 4 + (info.soft ? 2 : 0) + (info.two ? 1 : 0);
    const cached = this.cache.get(key);
    if (cached) return cached;
    const stand = new Float64Array(10);
    const hit = new Float64Array(10);
    const dbl = info.two ? new Float64Array(10) : null;
    const total = size(shoe);
    for (let k = 0; k < 10; k++) {
      const h = UPCARDS[k]!;
      const count = shoe[h]!;
      if (!count || !this.possible[k]) continue;
      const dealerHand = addCard(addCard(ZERO, this.up), h);
      if (ratio) {
        stand[k] = info.total > 21 ? -1 : payoff(info.total, this.dealerByRatio(dealerHand, shoe, shoeKey(shoe)));
        if (settled(info)) continue;
        let hitEv = 0;
        let doubleEv = 0;
        for (const c of UPCARDS) {
          const left = shoe[c]!;
          if (!left) continue;
          const drawn = addCard(info, c);
          if (drawn.total > 21) {
            hitEv -= left;
            doubleEv -= 2 * left;
          } else {
            const next = this.acts({ total: drawn.total, soft: drawn.soft, two: false }, shoe, depth + 1);
            hitEv += left * this.best(next, shoe)[k]!;
            if (dbl) doubleEv += left * 2 * next.stand[k]!;
          }
        }
        hit[k] = hitEv / total;
        if (dbl) dbl[k] = doubleEv / total;
        continue;
      }
      shoe[h] = count - 1;
      stand[k] = info.total > 21 ? -1 : payoff(info.total, this.dealer(shoe, dealerHand, shoeKey(shoe), new Map()));
      shoe[h] = count;
      if (settled(info)) continue;
      const n = total - 1;
      let hitEv = 0;
      let doubleEv = 0;
      for (const c of UPCARDS) {
        const left = shoe[c]! - (c === h ? 1 : 0); // 真实牌靴(未见的牌 − 暗牌)里这一类的张数
        if (left <= 0) continue;
        shoe[c] = shoe[c]! - 1;
        const drawn = addCard(info, c);
        if (drawn.total > 21) {
          hitEv -= left;
          doubleEv -= 2 * left;
        } else {
          const next = this.acts({ total: drawn.total, soft: drawn.soft, two: false }, shoe, depth + 1);
          hitEv += left * this.best(next, shoe)[k]!;
          if (dbl) doubleEv += left * 2 * next.stand[k]!;
        }
        shoe[c] = shoe[c]! + 1;
      }
      hit[k] = hitEv / n;
      if (dbl) dbl[k] = doubleEv / n;
    }
    if (settled(info)) {
      hit.fill(-Infinity);
      dbl?.fill(-Infinity);
    }
    const out: Acts = { hit, stand, double: dbl };
    this.cache.set(key, out);
    return out;
  }

  /**
   * 续打时闲家的选择:只按它看得到的牌比较各动作——未见的牌就是 shoe(含暗牌那一张),暗牌在其中等可能。
   * 返回选定动作按暗牌分列的价值。
   */
  private best(a: Acts, shoe: Shoe): Float64Array {
    let standEv = 0;
    let hitEv = 0;
    let doubleEv = 0;
    for (let k = 0; k < 10; k++) {
      const weight = this.possible[k] ? shoe[UPCARDS[k]!]! : 0;
      if (!weight) continue;
      standEv += weight * a.stand[k]!;
      hitEv += weight * a.hit[k]!;
      if (a.double) doubleEv += weight * a.double[k]!;
    }
    if (a.double && doubleEv > standEv && doubleEv >= hitEv) return a.double;
    return hitEv > standEv ? a.hit : a.stand;
  }

  /** 暗牌是 UPCARDS[k] 时,对子 pair 分牌后的价值:两手各补一张(都从未见的牌里抽),之后各自按最优打。 */
  private splitValue(shoe: Shoe, k: number, pair: number): number {
    const h = UPCARDS[k]!;
    const n = size(shoe) - 1;
    shoe[h] = shoe[h]! - 1;
    const dealerHand = addCard(addCard(ZERO, this.up), h);
    const hand = (c: number): Hand => addCard(addCard(ZERO, pair), c);
    // 分牌后的手牌一律按比例抽。
    const ratio = Number.POSITIVE_INFINITY;
    // 两手面对同一副未见的牌(含暗牌),一次算出各种暗牌下的价值,取暗牌 = h 的那一格。
    const one = (c: number): number => (pair === ACE ? payoff(hand(c).total, this.dealerByRatio(dealerHand, shoe, shoeKey(shoe))) : this.best(this.acts({ ...hand(c), two: true }, shoe, ratio), shoe)[k]!);
    let ev = 0;
    for (const c1 of UPCARDS) {
      const left1 = shoe[c1]!;
      if (!left1) continue;
      shoe[c1] = left1 - 1;
      for (const c2 of UPCARDS) {
        const left2 = shoe[c2]!;
        if (!left2) continue;
        shoe[c2] = left2 - 1;
        if (pair === ACE) ev += left1 * left2 * (one(c1) + one(c2));
        else {
          shoe[h] = shoe[h]! + 1; // 未见的牌要把暗牌算回去
          const first = this.acts({ ...hand(c1), two: true }, shoe, ratio);
          const second = c1 === c2 ? first : this.acts({ ...hand(c2), two: true }, shoe, ratio);
          ev += left1 * left2 * (this.best(first, shoe)[k]! + this.best(second, shoe)[k]!);
          shoe[h] = shoe[h]! - 1;
        }
        shoe[c2] = left2;
      }
      shoe[c1] = left1;
    }
    shoe[h] = shoe[h]! + 1;
    return ev / (n * (n - 1));
  }

  /**
   * 硬 17+ / 软 19+ 的起手:最优必然是停牌,续打里不再往下算;这里把要牌、加倍的期望按
   * 「再抽一张就停」精确算出来,只是为了对照时有个数。
   */
  private oneMoreCard(hand: Hand, shoe: Shoe, weight: (k: number) => number): { hit: number; double: number } {
    let hit = 0;
    let dbl = 0;
    let total = 0;
    for (let k = 0; k < 10; k++) {
      const w = weight(k);
      if (!w) continue;
      const h = UPCARDS[k]!;
      shoe[h] = shoe[h]! - 1;
      const dealerHand = addCard(addCard(ZERO, this.up), h);
      const n = size(shoe);
      for (const c of UPCARDS) {
        const left = shoe[c]!;
        if (!left) continue;
        shoe[c] = left - 1;
        const drawn = addCard(hand, c);
        const value = drawn.total > 21 ? -1 : payoff(drawn.total, this.dealer(shoe, dealerHand, shoeKey(shoe), new Map()));
        hit += w * left * value;
        dbl += w * left * 2 * value;
        shoe[c] = left;
      }
      shoe[h] = shoe[h]! + 1;
      total += w * n;
    }
    return { hit: hit / total, double: dbl / total };
  }

  /** 起手 (a, b) 对本明牌的各动作期望(每 1 注);不是对子时 split 为 null。投降固定是 −0.5。 */
  evs(a: number, b: number): ActionEvs {
    this.cache.clear(); // 上一手的牌靴状态不会再遇到:清掉缓存,免得越积越多。
    this.ratioCache.clear();
    const shoe = FRESH.slice();
    shoe[a]!--;
    shoe[b]!--;
    shoe[this.up]!--;
    const hand = addCard(addCard(ZERO, a), b);
    const { hit, stand, double: dbl } = this.acts({ ...hand, two: true }, shoe, 0);
    const weight = (k: number): number => (this.possible[k] ? shoe[UPCARDS[k]!]! : 0);
    const sum = { hit: 0, stand: 0, double: 0, split: 0, weight: 0 };
    for (let k = 0; k < 10; k++) {
      const w = weight(k);
      if (!w) continue;
      sum.hit += w * hit[k]!;
      sum.stand += w * stand[k]!;
      sum.double += w * dbl![k]!;
      if (a === b) sum.split += w * this.splitValue(shoe, k, a);
      sum.weight += w;
    }
    const extra = settled(hand) ? this.oneMoreCard(hand, shoe, weight) : null;
    return {
      hit: extra ? extra.hit : sum.hit / sum.weight,
      stand: sum.stand / sum.weight,
      double: extra ? extra.double : sum.double / sum.weight,
      split: a === b ? sum.split / sum.weight : null,
      surrender: -0.5,
    };
  }
}

const solvers = new Map<string, Solver>();
const solverFor = (rules: BlackjackRules, up: number, exactDepth: number): Solver => {
  const id = `${rules.hitsSoft17 ? 1 : 0}|${up}|${exactDepth}`;
  let solver = solvers.get(id);
  if (!solver) solvers.set(id, (solver = new Solver(rules, up, exactDepth)));
  return solver;
};

/** 起手两张牌对某个庄家明牌的各动作期望(每 1 注);不是对子时 split 为 null。投降固定是 −0.5。 */
export interface ActionEvs { hit: number; stand: number; double: number; split: number | null; surrender: number }

/**
 * 起手 (a, b) 对庄家明牌 up 的期望:整副新牌去掉这两张与明牌,暗牌按剩余的牌等可能。
 * 庄家明牌是 A 或 10 时,暗牌是黑杰克的情况不参与(那时轮不到闲家行动)。
 */
export function freshHandEvs(a: number, b: number, up: number, rules: BlackjackRules, exactDepth = 1): ActionEvs {
  return solverFor(rules, up, exactDepth).evs(a, b);
}

export type StrategyAction = 'H' | 'S' | 'D' | 'P' | 'R' | 'r';

/**
 * 一格里的最优动作。H 要牌、S 停牌、D 加倍、P 分牌;
 * R 投降(不能投降时改为要牌),r 投降(不能投降时改为停牌)——投降只在起手、没分过牌的那一手才有。
 */
export function bestAction(evs: ActionEvs): StrategyAction {
  const fallback: StrategyAction = evs.stand > evs.hit ? 'S' : 'H';
  let best: StrategyAction = fallback;
  let bestEv = Math.max(evs.hit, evs.stand);
  if (evs.double > bestEv) { best = 'D'; bestEv = evs.double; }
  if (evs.split !== null && evs.split > bestEv) { best = 'P'; bestEv = evs.split; }
  if (evs.surrender > bestEv) best = fallback === 'S' ? 'r' : 'R';
  return best;
}

/**
 * 按桌规算出总点数基本策略。硬牌的每个点数,对「能凑出这个点数的所有两张牌组合」按出现概率
 * 加权平均后再取最优(所以是总点数策略,不是某一种组合的);软牌和对子的组合唯一。
 */
export function computeStrategyChart(rules: BlackjackRules, exactDepth = 1): StrategyChart {
  const chart: StrategyChart = { hard: {}, soft: {}, pairs: {} };
  const empty = (): { hit: number; stand: number; double: number; weight: number } => ({ hit: 0, stand: 0, double: 0, weight: 0 });
  for (const up of UPCARDS) {
    const hard = new Map<number, ReturnType<typeof empty>>();
    const soft = new Map<number, ReturnType<typeof empty>>();
    for (const a of UPCARDS) {
      for (const b of UPCARDS) {
        if (b < a || isNatural(a, b)) continue;
        const hand = addCard(addCard(ZERO, a), b);
        // 有序牌对数:不同点数 = 张数相乘;同点数 = 张数 × (张数 − 1)。
        const weight = a === b ? FRESH[a]! * (FRESH[a]! - 1) : FRESH[a]! * FRESH[b]!;
        const evs = freshHandEvs(a, b, up, rules, exactDepth);
        if (a === b) {
          const row = a === ACE ? 11 : a;
          chart.pairs[row] = (chart.pairs[row] ?? '') + bestAction(evs);
        }
        const slot = (hand.soft ? soft : hard).get(hand.total) ?? empty();
        slot.hit += weight * evs.hit;
        slot.stand += weight * evs.stand;
        slot.double += weight * evs.double;
        slot.weight += weight;
        (hand.soft ? soft : hard).set(hand.total, slot);
      }
    }
    for (const [rows, table, lowest] of [[hard, chart.hard, 5], [soft, chart.soft, 13]] as const) {
      for (const [total, slot] of rows) {
        // 硬 4、软 12 只可能是对子(2,2 / A,A):只看对子行,不列在这里。
        if (total < lowest) continue;
        table[total] = (table[total] ?? '') + bestAction({ hit: slot.hit / slot.weight, stand: slot.stand / slot.weight, double: slot.double / slot.weight, split: null, surrender: -0.5 });
      }
    }
  }
  return chart;
}
