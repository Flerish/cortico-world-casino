/**
 * 21 点「基本策略教练」:按本桌规则从 blackjack-chart.ts 查基准动作,只做查表与合法性回退。
 * 表是 scripts/gen-blackjack-chart.mjs 按 blackjack-strategy.ts 的期望值算出来写进 chart 的,
 * 与规则书给模型看的两张表同源;这里不重新求解、不改规则,也不替模型下命令——回执里只给参考,
 * 记档里只记 AI 实际选了哪步、基准是哪步,结算时复盘。
 */
import { handValue, type Card } from './cards.ts';
import { BLACKJACK_CHART_H17, BLACKJACK_CHART_S17, type StrategyChart } from './blackjack-chart.ts';

export type BasicAction = 'hit' | 'stand' | 'double' | 'split' | 'surrender';
export type HandKind = 'hard' | 'soft' | 'pair';

export interface StrategyAdvice {
  /** 查表用的手牌分类:对子(首两张同点)/ 软手(A 记 11)/ 硬手。 */
  kind: HandKind;
  /** 回显用点数:硬/软手为总点数,对子为对子点数(A,A 记 11)。 */
  total: number;
  /** 庄家明牌点数类:1 = A,2–10(10/J/Q/K 记 10)。 */
  up: number;
  /** 表里该格原始字母(H/S/D/P/R/r)。 */
  chartCode: string;
  /** 结合当前可用动作后的有效字母(H/S/D/P/R/r)。 */
  code: string;
  /** 结合当前可用动作后的基准动作。 */
  action: BasicAction;
  /** 是否因表里的动作当前不可用而回退(如不能加倍改为要牌)。 */
  fallback: boolean;
}

export interface CoachInput {
  cards: readonly Card[];
  /** 庄家明牌 rank(1=A,11–13 = 10 值)。 */
  dealerUpcardRank: number;
  /** 庄家软 17 是否补牌(H17);false = S17。 */
  hitsSoft17?: boolean;
  /** 当前是否允许加倍(按本桌余额、单手上限等实际合法性)。 */
  canDouble?: boolean;
  /** 当前是否允许分牌(按已分过一次、余额等实际合法性)。 */
  canSplit?: boolean;
  /** 当前是否允许投降(仅起手未分牌的两张)。 */
  canSurrender?: boolean;
}

/** 21 点 AI 一步决策的留痕:实际动作 vs 基准动作。 */
export interface StrategyStep {
  action: BasicAction;
  base: BasicAction;
  code: string;
  kind: HandKind;
  total: number;
  up: number;
  /** AI 自己填的当前手胜率自估(0–1);没填则缺省。 */
  estimate?: number;
}

const chartOf = (hitsSoft17: boolean): StrategyChart => (hitsSoft17 ? BLACKJACK_CHART_H17 : BLACKJACK_CHART_S17);

/** 明牌 rank → 点数类 1(A),2–10(10 值合并)。 */
export function upcardClass(rank: number): number {
  if (!Number.isInteger(rank) || rank < 1 || rank > 13) throw new RangeError(`invalid dealer upcard rank: ${rank}`);
  return rank === 1 ? 1 : rank >= 10 ? 10 : rank;
}

/** 基准字母 → 实际动作;动作不可用时按基本策略回退。返回有效的字母与动作。 */
function resolve(raw: string, canDouble: boolean, canSurrender: boolean): { code: string; action: BasicAction; fallback: boolean } {
  switch (raw) {
    case 'H': return { code: 'H', action: 'hit', fallback: false };
    case 'S': return { code: 'S', action: 'stand', fallback: false };
    case 'D': return canDouble ? { code: 'D', action: 'double', fallback: false } : { code: 'H', action: 'hit', fallback: true };
    case 'R': return canSurrender ? { code: 'R', action: 'surrender', fallback: false } : { code: 'H', action: 'hit', fallback: true };
    case 'r': return canSurrender ? { code: 'r', action: 'surrender', fallback: false } : { code: 'S', action: 'stand', fallback: true };
    case 'P': return { code: 'P', action: 'split', fallback: false };
    default: throw new Error(`unknown basic-strategy code: ${raw}`);
  }
}

/**
 * 查基本策略表给一手牌的基准动作。不足两张牌(没有可决策的手)返回 null。
 * 不能分牌时,对子按非对子处理:除 A,A(改要牌)外,按硬点数查表(如 8,8 → 硬 16)。
 */
export function chartAdvice(input: CoachInput): StrategyAdvice | null {
  if (input.cards.length < 2) return null;
  const chart = chartOf(input.hitsSoft17 === true);
  const up = upcardClass(input.dealerUpcardRank);
  const col = up - 1; // 列顺序 A,2,…,10 恰好对应 1..10
  const canDouble = input.canDouble !== false;
  const canSplit = input.canSplit !== false;
  const canSurrender = input.canSurrender !== false;

  const ranks = input.cards.map((c) => (c.rank > 10 ? 10 : c.rank));
  const isPair = ranks.length === 2 && ranks[0] === ranks[1];
  const lookupHard = (total: number): string => {
    if (total >= 21) return 'S';
    if (total <= 4) return 'H';
    return chart.hard[total]![col]!;
  };
  const lookupSoft = (total: number): string => {
    if (total >= 21) return 'S';
    if (total < 13) return 'H';
    return chart.soft[total]![col]!;
  };

  if (isPair) {
    const total = ranks[0] === 1 ? 11 : ranks[0]!;
    const chartCode = chart.pairs[total]![col]!;
    if (chartCode === 'P' && canSplit) {
      const r = resolve('P', canDouble, canSurrender);
      return { kind: 'pair', total, up, chartCode, ...r };
    }
    if (chartCode === 'P') {
      // 不能分牌:对 A 要牌;其余按硬点数查表(对 10 的停牌等由硬表给出)。
      if (total === 11) return { kind: 'pair', total, up, chartCode, code: 'H', action: 'hit', fallback: true };
      const fallback = lookupHard(total * 2);
      const r = resolve(fallback, canDouble, canSurrender);
      return { kind: 'pair', total, up, chartCode, ...r, fallback: true };
    }
    const r = resolve(chartCode, canDouble, canSurrender);
    return { kind: 'pair', total, up, chartCode, ...r };
  }

  const value = handValue(input.cards);
  if (value.soft) {
    const chartCode = lookupSoft(value.total);
    const r = resolve(chartCode, canDouble, canSurrender);
    return { kind: 'soft', total: value.total, up, chartCode, ...r };
  }
  const chartCode = lookupHard(value.total);
  const r = resolve(chartCode, canDouble, canSurrender);
  return { kind: 'hard', total: value.total, up, chartCode, ...r };
}
