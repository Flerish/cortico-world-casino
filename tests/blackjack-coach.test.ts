/** 21 点基本策略教练:查表、合法性回退与边界。 */
import { describe, expect, it } from 'vitest';
import type { Card } from '../src/cards.ts';
import { chartAdvice, upcardClass, type CoachInput } from '../src/blackjack-coach.ts';

const c = (rank: number, suit = 0): Card => ({ rank, suit });
const advise = (cards: Card[], up: number, extra: Partial<CoachInput> = {}) =>
  chartAdvice({ cards, dealerUpcardRank: up, ...extra });

describe('21 点基本策略教练', () => {
  it('硬 16 对 10:表为投降;不能投降时改为要牌', () => {
    expect(advise([c(10), c(6)], 10)).toMatchObject({
      kind: 'hard', total: 16, up: 10, chartCode: 'R', code: 'R', action: 'surrender', fallback: false,
    });
    expect(advise([c(10), c(6)], 10, { canSurrender: false })).toMatchObject({
      chartCode: 'R', code: 'H', action: 'hit', fallback: true,
    });
  });

  it('软手表与加倍回退;三张牌虽按软手查表但加倍已不可用', () => {
    expect(advise([c(1), c(7)], 6)).toMatchObject({
      kind: 'soft', total: 18, up: 6, chartCode: 'D', action: 'double', fallback: false,
    });
    expect(advise([c(1), c(7)], 6, { canDouble: false })).toMatchObject({
      chartCode: 'D', code: 'H', action: 'hit', fallback: true,
    });
    expect(advise([c(1), c(2), c(5)], 6, { canDouble: false })).toMatchObject({
      kind: 'soft', total: 18, chartCode: 'D', action: 'hit', fallback: true,
    });
    // 软 18 对 9 在 S17 表里是要牌
    expect(advise([c(1), c(7)], 9)).toMatchObject({ chartCode: 'H', action: 'hit' });
  });

  it('对子:8,8 对 6 分牌;不能分牌按硬点数查表;A,A 不能分时改要牌', () => {
    expect(advise([c(8, 0), c(8, 1)], 6)).toMatchObject({
      kind: 'pair', total: 8, up: 6, chartCode: 'P', code: 'P', action: 'split', fallback: false,
    });
    expect(advise([c(8, 0), c(8, 1)], 6, { canSplit: false })).toMatchObject({
      kind: 'pair', total: 8, chartCode: 'P', code: 'S', action: 'stand', fallback: true,
    });
    expect(advise([c(1, 0), c(1, 1)], 10, { canSplit: false })).toMatchObject({
      kind: 'pair', total: 11, chartCode: 'P', code: 'H', action: 'hit', fallback: true,
    });
    // 对 5 不算对子表里的分牌,表本身让加倍/要牌
    expect(advise([c(5, 0), c(5, 1)], 6)).toMatchObject({ kind: 'pair', chartCode: 'D', action: 'double' });
    // 对 10 永远停牌
    expect(advise([c(10, 0), c(12, 1)], 6)).toMatchObject({ kind: 'pair', chartCode: 'S', action: 'stand' });
  });

  it('三张牌不再看对子行;投降不可用时按表回退', () => {
    // 5+5+6 = 硬 16 对 10:R,但三张牌不能投降 → 回退要牌
    expect(advise([c(5), c(5), c(6)], 10, { canSurrender: false, canDouble: false })).toMatchObject({
      kind: 'hard', total: 16, chartCode: 'R', code: 'H', action: 'hit', fallback: true,
    });
    // 两张牌 21 直接停牌
    expect(advise([c(1), c(13)], 10)).toMatchObject({ kind: 'soft', total: 21, code: 'S', action: 'stand' });
  });

  it('明牌 A/10 点数类合并;不足两张牌不给参考;非法明牌报错', () => {
    expect(upcardClass(1)).toBe(1);
    expect(upcardClass(10)).toBe(10);
    expect(upcardClass(11)).toBe(10);
    expect(upcardClass(13)).toBe(10);
    expect(advise([c(10), c(6)], 12)).toMatchObject({ up: 10, chartCode: 'R' });
    expect(chartAdvice({ cards: [c(10)], dealerUpcardRank: 10 })).toBeNull();
    expect(() => upcardClass(0)).toThrow();
  });

  it('软 17 补牌(H17)换表:7,7 对 A 投降;硬 17 对 A 记 r,不能投降时停牌', () => {
    expect(advise([c(7, 0), c(7, 1)], 1, { hitsSoft17: true })).toMatchObject({
      chartCode: 'R', code: 'R', action: 'surrender',
    });
    expect(advise([c(7, 0), c(7, 1)], 1)).toMatchObject({ chartCode: 'H', action: 'hit' });
    expect(advise([c(10), c(7)], 1, { hitsSoft17: true, canSurrender: false })).toMatchObject({
      kind: 'hard', total: 17, chartCode: 'r', code: 'S', action: 'stand', fallback: true,
    });
    expect(advise([c(10), c(7)], 1, { hitsSoft17: true })).toMatchObject({
      chartCode: 'r', code: 'r', action: 'surrender', fallback: false,
    });
  });
});
