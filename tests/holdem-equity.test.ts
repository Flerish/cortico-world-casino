/** 德州翻牌后摊牌胜率参考:精确枚举随机对手。 */
import { describe, expect, it } from 'vitest';
import type { Card } from '../src/cards.ts';
import { bestPokerHand, comparePokerHands, type Card as CardType } from '../src/cards.ts';
import { holdemEquity } from '../src/holdem-equity.ts';

const c = (rank: number, suit: number): Card => ({ rank, suit });

/** 暴力参考:固定 7 张比牌用既有 bestPokerHand,枚举对手两张未见牌。 */
function bruteRiverEquity(hole: CardType[], board: CardType[]): number {
  const used = new Set([...hole, ...board].map((x) => `${x.rank}-${x.suit}`));
  const deck: CardType[] = [];
  for (let r = 1; r <= 13; r++) for (let s = 0; s < 4; s++) if (!used.has(`${r}-${s}`)) deck.push(c(r, s));
  const hero = bestPokerHand([...hole, ...board]).rank;
  let win = 0;
  let tie = 0;
  let total = 0;
  for (let i = 0; i < deck.length; i++) {
    for (let j = i + 1; j < deck.length; j++) {
      const villain = bestPokerHand([deck[i]!, deck[j]!, ...board]).rank;
      const cmp = comparePokerHands(hero, villain);
      total++;
      if (cmp > 0) win++;
      else if (cmp === 0) tie++;
    }
  }
  return (win + tie / 2) / total;
}

describe('德州翻牌后胜率参考', () => {
  it('河牌圈与暴力枚举(bestPokerHand)逐项一致', () => {
    const cases: Array<{ hole: Card[]; board: Card[] }> = [
      { hole: [c(12, 3), c(12, 0)], board: [c(12, 1), c(5, 2), c(5, 0), c(9, 3), c(2, 1)] }, // 葫芦牌面
      { hole: [c(1, 0), c(10, 0)], board: [c(5, 0), c(7, 0), c(9, 0), c(13, 1), c(2, 2)] }, // 同花听成
      { hole: [c(8, 1), c(7, 2)], board: [c(6, 3), c(5, 0), c(4, 1), c(13, 2), c(2, 3)] }, // 顺子
    ];
    for (const item of cases) {
      const fast = holdemEquity(item.hole, item.board)!;
      expect(fast.equity).toBeCloseTo(bruteRiverEquity(item.hole, item.board), 10);
      expect(fast.runouts).toBe(990);
    }
  });

  it('河牌圈:皇家同花必胜;公共牌即最大牌时平分', () => {
    const board = [c(1, 0), c(13, 0), c(12, 0), c(11, 0), c(2, 1)]; // A♠ K♠ Q♠ J♠ 2♦
    const nuts = holdemEquity([c(10, 0), c(3, 2)], board)!; // 10♠ 3♣ → 皇家同花
    expect(nuts.runouts).toBe(990); // C(45,2)
    expect(nuts.equity).toBe(1);

    const boardPlays = [c(1, 0), c(13, 0), c(12, 0), c(11, 0), c(10, 0)]; // 公共牌本身就是皇家同花
    const tied = holdemEquity([c(2, 2), c(3, 2)], boardPlays)!;
    expect(tied.equity).toBe(0.5);
    expect(tied.tie).toBe(1);
  });

  it('转牌圈与翻牌圈:精确枚举且样本数正确;翻牌前返回 null', () => {
    const hole = [c(1, 0), c(1, 1)]; // A♠ A♥
    const turn = [c(13, 2), c(7, 3), c(2, 2), c(9, 0)];
    const t = holdemEquity(hole, turn)!;
    expect(t.runouts).toBe(1035 * 44); // C(46,2) × 剩余 44 张河牌
    expect(t.equity).toBeGreaterThan(0.7);
    expect(t.win + t.tie).toBeLessThanOrEqual(1.0000001);

    const flop = [c(13, 2), c(7, 3), c(2, 1)];
    const f = holdemEquity(hole, flop)!;
    expect(f.runouts).toBe(1081 * 990); // C(47,2) 对手 × C(45,2) 转河
    expect(f.equity).toBeGreaterThan(0.7);
    expect(f.equity).toBeLessThan(0.95);

    expect(holdemEquity(hole, [])).toBeNull();
    expect(holdemEquity(hole, [c(13, 2), c(7, 3)])).toBeNull();
    // 重复牌非法
    expect(holdemEquity([c(1, 0), c(1, 1)], [c(1, 0), c(7, 3), c(2, 1)])).toBeNull();
  });

  it('同一牌面缓存结果一致(与花色顺序/底牌顺序无关)', () => {
    const a = holdemEquity([c(1, 2), c(12, 3)], [c(5, 0), c(6, 1), c(2, 2)])!;
    const b = holdemEquity([c(12, 3), c(1, 2)], [c(2, 2), c(5, 0), c(6, 1)])!;
    expect(b).toBe(a);
    expect(a.equity).toBeGreaterThan(0);
    expect(a.equity).toBeLessThan(1);
  });
});
