/** 21 点基本策略:按桌规算期望值的求解器,与嵌进规则书的两张策略表。 */
import { describe, expect, it } from 'vitest';
import { bestAction, computeStrategyChart, freshHandEvs } from '../src/blackjack-strategy.ts';
import { BLACKJACK_CHART_H17, BLACKJACK_CHART_S17 } from '../src/blackjack-chart.ts';

const S17 = { hitsSoft17: false };
const H17 = { hitsSoft17: true };
/** 点数类:0 = A,2–9 = 点数,10 = 10 值。 */
const pick = (a: number, b: number, up: number, rules = S17): string => bestAction(freshHandEvs(a, b, up, rules));

describe('21 点期望值求解器', () => {
  it('停牌与加倍逐张精确:与另写的暴力枚举一致', () => {
    const ten = freshHandEvs(2, 9, 10, S17);
    expect(ten.stand).toBeCloseTo(-0.5368, 3);
    expect(ten.double).toBeCloseTo(0.1428, 3);
    const pair = freshHandEvs(2, 2, 10, S17);
    expect(pair.stand).toBeCloseTo(-0.5471, 3);
    expect(pair.double).toBeCloseTo(-1.0943, 3);
    expect(freshHandEvs(5, 5, 6, S17).double).toBeCloseTo(0.7236, 3);
  });

  it('续打只按闲家看得到的牌决策:要牌期望与洗牌模拟对得上', () => {
    // 参考值来自上百万次洗牌模拟(强制要牌,之后按基本策略打,所以模拟值略低于最优)。
    expect(Math.abs(freshHandEvs(9, 7, 10, S17).hit + 0.5126)).toBeLessThan(0.005);
    expect(Math.abs(freshHandEvs(2, 9, 2, S17).hit - 0.2638)).toBeLessThan(0.005);
    expect(Math.abs(freshHandEvs(0, 7, 2, S17).hit - 0.0655)).toBeLessThan(0.005);
  });

  it('分牌期望与洗牌模拟对得上;9,9 对 7 是停牌而不是分牌', () => {
    // 偷看暗牌的旧算法把这一格的分牌算成 0.49、反超停牌;正确的期望在 0.36 左右。
    const nines = freshHandEvs(9, 9, 7, S17);
    expect(nines.stand).toBeCloseTo(0.4011, 3);
    expect(Math.abs(nines.split! - 0.3626)).toBeLessThan(0.015);
    expect(bestAction(nines)).toBe('S');
    expect(Math.abs(freshHandEvs(0, 0, 10, S17).split! - 0.195)).toBeLessThan(0.01);
    expect(Math.abs(freshHandEvs(8, 8, 0, S17).split! + 0.3398)).toBeLessThan(0.01);
    expect(Math.abs(freshHandEvs(6, 6, 7, S17).split! + 0.1982)).toBeLessThan(0.015);
    expect(Math.abs(freshHandEvs(2, 2, 10, S17).split! + 0.4515)).toBeLessThan(0.015);
  });

  it('经典格子的结论;软 17 补牌的桌规换一张表', () => {
    expect(pick(0, 0, 10)).toBe('P'); // A,A 永远分
    expect(pick(10, 10, 6)).toBe('S'); // 10,10 永远不分
    expect(pick(8, 8, 6)).toBe('P');
    expect(pick(2, 9, 0)).toBe('D'); // 单副牌:11 点对 A 也加倍
    expect(pick(0, 8, 6)).toBe('D'); // 单副牌:A,8 对 6 加倍
    expect(pick(9, 7, 10)).toBe('R'); // 16 点对 10 投降,不能投降时要牌
    expect(pick(2, 3, 5)).toBe('H'); // 5 点不加倍
    expect(pick(9, 8, 0)).toBe('S');
    expect(pick(7, 7, 0, H17)).toBe('R'); // H17:7,7 对 A 投降
    expect(pick(7, 10, 0, H17)).toBe('r'); // H17:7+10 的 17 点对 A 投降,不能投降时停牌
  });

  it('表的形状:硬 5–20、软 13–20、对子 2–10 与 A,每行 10 格', () => {
    for (const chart of [BLACKJACK_CHART_S17, BLACKJACK_CHART_H17]) {
      expect(Object.keys(chart.hard).map(Number)).toEqual(Array.from({ length: 16 }, (_, i) => i + 5));
      expect(Object.keys(chart.soft).map(Number)).toEqual(Array.from({ length: 8 }, (_, i) => i + 13));
      expect(Object.keys(chart.pairs).map(Number)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
      for (const row of [...Object.values(chart.hard), ...Object.values(chart.soft), ...Object.values(chart.pairs)]) {
        expect(row).toMatch(/^[HSDPRr]{10}$/);
      }
    }
    expect(BLACKJACK_CHART_S17).not.toEqual(BLACKJACK_CHART_H17);
  });

  it('嵌入的两张表与求解器重算的结果逐格一致(改了算法或桌规就重跑 scripts/gen-blackjack-chart.mjs)', () => {
    expect(computeStrategyChart(S17)).toEqual(BLACKJACK_CHART_S17);
    expect(computeStrategyChart(H17)).toEqual(BLACKJACK_CHART_H17);
  });
});
