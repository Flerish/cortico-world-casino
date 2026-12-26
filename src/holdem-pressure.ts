/**
 * 德州「施压结果」的口径与累计。施压 = 成功的主动下注/加注(盲注、跟注、过牌、弃牌都不算)。
 * 只给已结算的一手按结果归类:弃牌局只看谁赢谁弃,不涉及任何一方的牌;摊牌局才用双方公开的成牌类别。
 * 这里不判断意图,任何一项都不叫「诈唬」。纯计算、不做 IO,累计结果归 HoldemState.pressureStats。
 */
import { POKER_CATS } from './cards.ts';
import type {
  HoldemActionRecord,
  HoldemPressureMadeCount,
  HoldemPressureOutcome,
  HoldemPressureStats,
} from './table.ts';

/** 施压对局达到这个手数才不提示「样本较少」;与个人档案的小样本门槛一致。 */
export const PRESSURE_SAMPLE_MIN = 10;

type Seat = 'ai' | 'player';

/** 该方在这一手是否主动下注/加注过;旧档没有行动线时视为没有。 */
export function holdemPressured(log: readonly HoldemActionRecord[] | undefined, seat: Seat): boolean {
  return Boolean(log?.some((entry) => entry.actor === seat && (entry.action === 'bet' || entry.action === 'raise')));
}

/**
 * 给一方的一手按结果定性;这一手没施压过返回 null。
 * 弃牌局只看结果:该方是赢家即收池,否则是该方自己弃牌。赢家与结束方式对不上的存档不下结论。
 */
export function holdemPressureOutcome(input: {
  log: readonly HoldemActionRecord[] | undefined;
  seat: Seat;
  winner: 'ai' | 'player' | 'split';
  by: 'fold' | 'showdown';
}): HoldemPressureOutcome | null {
  if (!holdemPressured(input.log, input.seat)) return null;
  const other: Seat = input.seat === 'ai' ? 'player' : 'ai';
  if (input.by === 'fold') {
    if (input.winner === input.seat) return 'wonByFold';
    return input.winner === other ? 'foldedLater' : null;
  }
  if (input.winner === input.seat) return 'showdownWon';
  return input.winner === other ? 'showdownLost' : 'showdownTied';
}

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

/** 存档里读出来的计数可能是旧档或坏数据:不是非负安全整数的一律按 0。 */
const count = (n: unknown): number => (isCount(n) ? n : 0);

function madeCount(raw: unknown): HoldemPressureMadeCount {
  if (!raw || typeof raw !== 'object') return { won: 0, lost: 0, tied: 0 };
  const { won, lost, tied } = raw as Record<string, unknown>;
  return { won: count(won), lost: count(lost), tied: count(tied) };
}

/** 一份全 0 的统计(成牌类别固定 9 项,与 POKER_CATS 同序)。 */
export function emptyHoldemPressureStats(): HoldemPressureStats {
  return {
    hands: 0, wonByFold: 0, foldedLater: 0, showdownWon: 0, showdownLost: 0, showdownTied: 0,
    made: POKER_CATS.map(() => ({ won: 0, lost: 0, tied: 0 })),
  };
}

/**
 * 把一手的结果并入本场统计,返回新对象、不改动传入值(旧档缺省时直接从 0 起算)。
 * madeCat 是该方摊牌时的成牌类别,只在摊牌局传入;类别非法时仍计入胜负,只是不进成牌分布。
 */
export function accumulateHoldemPressure(
  stats: HoldemPressureStats | undefined,
  outcome: HoldemPressureOutcome,
  madeCat: number | null = null,
): HoldemPressureStats {
  const next = emptyHoldemPressureStats();
  // 存档里的旧值按未知输入逐项收窄,坏数据不让查状态和结算中断。
  const source: unknown = stats;
  if (source && typeof source === 'object') {
    const previous = source as Record<string, unknown>;
    next.hands = count(previous.hands);
    next.wonByFold = count(previous.wonByFold);
    next.foldedLater = count(previous.foldedLater);
    next.showdownWon = count(previous.showdownWon);
    next.showdownLost = count(previous.showdownLost);
    next.showdownTied = count(previous.showdownTied);
    if (Array.isArray(previous.made)) {
      const made = previous.made as unknown[];
      next.made = next.made.map((_, cat) => madeCount(made[cat]));
    }
  }
  next.hands++;
  if (outcome === 'wonByFold') next.wonByFold++;
  else if (outcome === 'foldedLater') next.foldedLater++;
  else if (outcome === 'showdownWon') next.showdownWon++;
  else if (outcome === 'showdownLost') next.showdownLost++;
  else next.showdownTied++;
  if (madeCat !== null && Number.isInteger(madeCat) && madeCat >= 0 && madeCat < next.made.length) {
    const slot = next.made[madeCat]!;
    if (outcome === 'showdownWon') slot.won++;
    else if (outcome === 'showdownLost') slot.lost++;
    else if (outcome === 'showdownTied') slot.tied++;
  }
  return next;
}
