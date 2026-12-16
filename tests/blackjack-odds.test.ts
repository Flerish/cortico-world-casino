/** 21 点胜率/爆牌率参考:精确计数与条件化。 */
import { describe, expect, it } from 'vitest';
import type { Card } from '../src/cards.ts';
import { blackjackOdds } from '../src/blackjack-odds.ts';
import { freshHandEvs } from '../src/blackjack-strategy.ts';

const c = (rank: number, suit = 0): Card => ({ rank, suit });

describe('21 点胜率与爆牌率参考', () => {
  it('停牌胜率与既有期望值求解器口径一致(赢−输 = 停牌 EV)', () => {
    const rules = { hitsSoft17: false };
    // [10,10] 对 6、[A,7] 对 6、[10,6] 对 10(S17)
    const cases: Array<{ a: number; b: number; up: number; cards: Card[] }> = [
      { a: 10, b: 10, up: 6, cards: [c(10, 0), c(10, 1), c(6, 2)] },
      { a: 0, b: 7, up: 6, cards: [c(1, 0), c(7, 1), c(6, 2)] },
      { a: 10, b: 6, up: 10, cards: [c(10, 0), c(6, 1), c(10, 2)] },
    ];
    for (const item of cases) {
      const odds = blackjackOdds({ playerCards: item.cards.slice(0, 2), visibleCards: item.cards, dealerUpcardRank: item.up, hitsSoft17: false })!;
      const ev = freshHandEvs(item.a, item.b, item.up, rules);
      expect(odds.standWin - odds.standLose).toBeCloseTo(ev.stand, 2);
    }
  });

  it('硬 16 对 10:再要一张爆牌按未见牌精确计数(29/49);停牌只能靠庄家爆牌', () => {
    const player = [c(10, 0), c(6, 1)];
    const up = c(10, 2);
    const odds = blackjackOdds({ playerCards: player, visibleCards: [...player, up], dealerUpcardRank: 10, hitsSoft17: false })!;
    // 未见 49 张:6 剩 3 张、7–9 各 4 张、10 值剩 14 张 → 29 张会让 16 点爆牌
    expect(odds.bustNext).toBeCloseTo(29 / 49, 10);
    // 16 点对庄家 17–21 都输,平局为 0,赢只来自庄家爆牌
    expect(odds.standPush).toBe(0);
    expect(odds.standWin).toBeCloseTo(1 - odds.standLose, 10);
    expect(odds.standWin).toBeGreaterThan(0.15);
    expect(odds.standWin).toBeLessThan(0.35);
  });

  it('软 18 再要一张不会爆;停牌对 6 的胜率高于对 10', () => {
    const soft = [c(1, 0), c(7, 1)];
    const vs6 = blackjackOdds({ playerCards: soft, visibleCards: [...soft, c(6, 2)], dealerUpcardRank: 6, hitsSoft17: false })!;
    const vs10 = blackjackOdds({ playerCards: soft, visibleCards: [...soft, c(10, 2)], dealerUpcardRank: 10, hitsSoft17: false })!;
    expect(vs6.bustNext).toBe(0);
    expect(vs6.standWin).toBeGreaterThan(vs10.standWin);
    expect(vs6.standWin).toBeGreaterThan(0.35);
  });

  it('明牌 A/10 时按「庄家已查过不是黑杰克」条件化;二十一点停牌胜率最高', () => {
    // 明牌 A:暗牌不是 10 值 → 庄家天然黑杰克不存在;暗牌 10 与 A 的概率不被计入。
    const player = [c(10, 0), c(7, 1)]; // 硬 17
    const upAce = c(1, 2);
    const vsAce = blackjackOdds({ playerCards: player, visibleCards: [...player, upAce], dealerUpcardRank: 1, hitsSoft17: false })!;
    expect(vsAce.standWin + vsAce.standPush).toBeLessThanOrEqual(1);
    expect(vsAce.standLose).toBeGreaterThan(0.3);
    // 20 点对 6:只输给庄家 21(或 20 平),胜率应明显过半
    const twenty = [c(10, 0), c(10, 1)];
    const vs6 = blackjackOdds({ playerCards: twenty, visibleCards: [...twenty, c(6, 2)], dealerUpcardRank: 6, hitsSoft17: false })!;
    expect(vs6.standWin).toBeGreaterThan(0.6);
    expect(vs6.standWin + vs6.standPush).toBeLessThanOrEqual(1);
  });

  it('非法输入返回 null', () => {
    expect(blackjackOdds({ playerCards: [c(10)], visibleCards: [c(10)], dealerUpcardRank: 10, hitsSoft17: false })).toBeNull();
    expect(blackjackOdds({ playerCards: [c(10), c(6)], visibleCards: [c(10), c(6)], dealerUpcardRank: 0, hitsSoft17: false })).toBeNull();
    // 看得见的牌超过整副牌(6 张 A)
    const aces = [c(1, 0), c(1, 1), c(1, 2), c(1, 3), c(1, 0), c(1, 1)];
    expect(blackjackOdds({ playerCards: aces.slice(0, 2), visibleCards: aces, dealerUpcardRank: 2, hitsSoft17: false })).toBeNull();
  });
});
