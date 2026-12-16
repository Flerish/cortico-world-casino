/**
 * 德州翻牌后摊牌胜率参考:对手按「未见的牌里随机两张」估算,平局算半胜。
 * 翻牌圈/转牌圈/河牌圈都精确枚举剩余牌(翻牌圈约 107 万个摊牌,首次计算几十到几百毫秒,之后按牌面缓存)。
 * 不推测对手范围、不给打法建议;翻牌前不计算(对手范围与底池赔率另有口径)。
 */
import type { Card } from './cards.ts';

export interface HoldemEquity {
  /** 胜率(赢 1 + 平局 0.5)/ 全部摊牌,0–1。 */
  equity: number;
  /** 赢的比例,0–1。 */
  win: number;
  /** 平局比例,0–1。 */
  tie: number;
  /** 摊牌样本数(对手两张组合 × 后续公共牌组合)。 */
  runouts: number;
}

/** 点数 rank(A=14)<<2 | 花色,取值 8–59;非法返回 -1。 */
function cardId(card: Card): number {
  if (!Number.isInteger(card.rank) || card.rank < 1 || card.rank > 13 || !Number.isInteger(card.suit) || card.suit < 0 || card.suit > 3) return -1;
  const r = card.rank === 1 ? 14 : card.rank;
  return (r << 2) | card.suit;
}

const FRESH_IDS: readonly number[] = (() => {
  const ids: number[] = [];
  for (let r = 2; r <= 14; r++) for (let s = 0; s < 4; s++) ids.push((r << 2) | s);
  return ids;
})();

const rankCount = new Uint8Array(15);
const suitCount = new Uint8Array(4);
const suitMasks = new Uint16Array(4);

function straightHigh(mask: number): number {
  // A 也能当 1 用:A-2-3-4-5 的轮子。
  const m = mask | ((mask & (1 << 14)) !== 0 ? 1 << 1 : 0);
  for (let hi = 14; hi >= 5; hi--) {
    const need = 0x1f << (hi - 4);
    if ((m & need) === need) return hi;
  }
  return 0;
}

/** 7 张牌(ids 长度 7)的牌力整数,越大越强;结构与 evaluate5 的类别顺序一致。 */
function score7(ids: Int32Array): number {
  rankCount.fill(0);
  suitCount.fill(0);
  suitMasks.fill(0);
  let rankMask = 0;
  for (let i = 0; i < 7; i++) {
    const id = ids[i]!;
    const r = id >> 2;
    const s = id & 3;
    rankCount[r]!++;
    rankMask |= 1 << r;
    suitCount[s]!++;
    suitMasks[s]! |= 1 << r;
  }
  let flushSuit = -1;
  for (let s = 0; s < 4; s++) if (suitCount[s]! >= 5) flushSuit = s;
  if (flushSuit >= 0) {
    const sf = straightHigh(suitMasks[flushSuit]!);
    if (sf) return (8 << 20) | (sf << 16);
  }
  let quad = 0;
  let trip1 = 0;
  let trip2 = 0;
  let pair1 = 0;
  let pair2 = 0;
  for (let r = 14; r >= 2; r--) {
    const c = rankCount[r]!;
    if (c === 4) quad = r;
    else if (c === 3) {
      if (!trip1) trip1 = r;
      else if (!trip2) trip2 = r;
    } else if (c === 2) {
      if (!pair1) pair1 = r;
      else if (!pair2) pair2 = r;
    }
  }
  if (quad) {
    let kicker = 0;
    for (let r = 14; r >= 2; r--) if (r !== quad && rankCount[r]!) { kicker = r; break; }
    return (7 << 20) | (quad << 16) | (kicker << 12);
  }
  if (trip1 && (pair1 || trip2)) {
    const pair = Math.max(pair1, trip2);
    return (6 << 20) | (trip1 << 16) | (pair << 12);
  }
  if (flushSuit >= 0) {
    let packed = 5 << 20;
    let shift = 16;
    const mask = suitMasks[flushSuit]!;
    for (let r = 14; r >= 2 && shift >= 0; r--) {
      if (mask & (1 << r)) {
        packed |= r << shift;
        shift -= 4;
      }
    }
    return packed;
  }
  const st = straightHigh(rankMask);
  if (st) return (4 << 20) | (st << 16);
  if (trip1) {
    let packed = 3 << 20 | (trip1 << 16);
    let shift = 12;
    for (let r = 14; r >= 2 && shift >= 8; r--) {
      if (r !== trip1 && rankCount[r]!) {
        packed |= r << shift;
        shift -= 4;
      }
    }
    return packed;
  }
  if (pair1 && pair2) {
    let kicker = 0;
    for (let r = 14; r >= 2; r--) if (r !== pair1 && r !== pair2 && rankCount[r]!) { kicker = r; break; }
    return (2 << 20) | (pair1 << 16) | (pair2 << 12) | (kicker << 8);
  }
  if (pair1) {
    let packed = 1 << 20 | (pair1 << 16);
    let shift = 12;
    for (let r = 14; r >= 2 && shift >= 4; r--) {
      if (r !== pair1 && rankCount[r]!) {
        packed |= r << shift;
        shift -= 4;
      }
    }
    return packed;
  }
  let packed = 0;
  let shift = 16;
  for (let r = 14; r >= 2 && shift >= 0; r--) {
    if (rankCount[r]!) {
      packed |= r << shift;
      shift -= 4;
    }
  }
  return packed;
}

const cache = new Map<string, HoldemEquity>();

/** 只有公共牌 3–5 张且底牌 2 张时返回;牌面不足(翻牌前)或非法/重复牌返回 null。 */
export function holdemEquity(hole: readonly Card[], board: readonly Card[]): HoldemEquity | null {
  if (hole.length !== 2 || board.length < 3 || board.length > 5) return null;
  const holeIds = hole.map(cardId);
  const boardIds = board.map(cardId);
  if (holeIds.some((id) => id < 0) || boardIds.some((id) => id < 0)) return null;
  let usedMask = 0n;
  for (const id of [...holeIds, ...boardIds]) {
    const bit = 1n << BigInt(id);
    if (usedMask & bit) return null;
    usedMask |= bit;
  }
  const key = `${[...holeIds].sort((a, b) => a - b).join('.')}|${[...boardIds].sort((a, b) => a - b).join('.')}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const deck = FRESH_IDS.filter((id) => !(usedMask & (1n << BigInt(id))));
  const hero = new Int32Array(7);
  const villain = new Int32Array(7);
  hero[0] = holeIds[0]!;
  hero[1] = holeIds[1]!;
  for (let i = 0; i < board.length; i++) {
    hero[2 + i] = boardIds[i]!;
    villain[2 + i] = boardIds[i]!;
  }
  let win = 0;
  let tie = 0;
  let runouts = 0;
  const tally = (a: number, b: number): void => {
    runouts++;
    if (a > b) win++;
    else if (a === b) tie++;
  };
  const n = deck.length;
  if (board.length === 5) {
    const hs = score7(hero);
    for (let i = 0; i < n; i++) {
      villain[0] = deck[i]!;
      for (let j = i + 1; j < n; j++) {
        villain[1] = deck[j]!;
        tally(hs, score7(villain));
      }
    }
  } else if (board.length === 4) {
    const heroScores = new Int32Array(n);
    for (let r = 0; r < n; r++) {
      hero[6] = deck[r]!;
      heroScores[r] = score7(hero);
    }
    for (let i = 0; i < n; i++) {
      villain[0] = deck[i]!;
      for (let j = i + 1; j < n; j++) {
        if (j === i) continue;
        villain[1] = deck[j]!;
        for (let r = 0; r < n; r++) {
          if (r === i || r === j) continue;
          villain[6] = deck[r]!;
          tally(heroScores[r]!, score7(villain));
        }
      }
    }
  } else {
    // 翻牌圈:外层枚举转牌+河牌,内层枚举对手两张未见牌。
    for (let a = 0; a < n; a++) {
      for (let b = a + 1; b < n; b++) {
        hero[5] = deck[a]!;
        hero[6] = deck[b]!;
        const hs = score7(hero);
        villain[5] = deck[a]!;
        villain[6] = deck[b]!;
        for (let i = 0; i < n; i++) {
          if (i === a || i === b) continue;
          villain[0] = deck[i]!;
          for (let j = i + 1; j < n; j++) {
            if (j === a || j === b) continue;
            villain[1] = deck[j]!;
            tally(hs, score7(villain));
          }
        }
      }
    }
  }
  const result: HoldemEquity = {
    equity: (win + tie / 2) / runouts,
    win: win / runouts,
    tie: tie / runouts,
    runouts,
  };
  if (cache.size > 64) cache.clear();
  cache.set(key, result);
  return result;
}
