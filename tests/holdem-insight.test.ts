import { describe, expect, it } from 'vitest';
import { holdemInsight } from '../src/holdem-insight.ts';

const card = (rank: number, suit = 0) => ({ rank, suit });

describe('德州速读(成牌与听牌)', () => {
  it('翻牌前只报底牌性质', () => {
    expect(holdemInsight([card(14), card(14, 1)], [])).toMatchObject({ made: null, preflop: { pair: true, suited: false } });
    expect(holdemInsight([card(1, 1), card(13, 1)], []).preflop).toEqual({ pair: false, suited: true });
    expect(holdemInsight([card(5), card(9, 1)], []).preflop).toEqual({ pair: false, suited: false });
  });

  it('成牌识别;「与公共牌相同」只在河牌圈判断', () => {
    // 底牌 2♦3♦,公共牌 A♠K♥Q♣:高牌 A;翻牌圈不判断是否与公共牌相同。
    const flop = holdemInsight([card(2, 3), card(3, 3)], [card(1, 0), card(13, 1), card(12, 2)]);
    expect(flop.made).toMatchObject({ cat: 0, keys: [14, 13, 12, 3, 2], playsBoard: false });
    expect(flop.flushDraw).toBeNull();
    expect(flop.straightDraw).toBeNull();
    // 底牌 A♠K♥,公共牌 A♦7♣2♠:一对 A。
    const pair = holdemInsight([card(1, 0), card(13, 1)], [card(1, 3), card(7, 2), card(2, 0)]);
    expect(pair.made).toMatchObject({ cat: 1, keys: [14, 13, 7, 2], playsBoard: false });
    // 河牌圈公共牌自成皇家同花顺:底牌没起作用,对手也有同样的牌。
    const boardRoyal = [card(1, 1), card(13, 1), card(12, 1), card(11, 1), card(10, 1)];
    expect(holdemInsight([card(2, 3), card(3, 3)], boardRoyal).made).toMatchObject({ cat: 8, keys: [14], playsBoard: true });
    // 河牌圈底牌 A 让高牌变大:与公共牌不同。
    const aceHigh = holdemInsight([card(1, 0), card(4, 3)], [card(13, 0), card(9, 1), card(7, 2), card(3, 3), card(2, 0)]);
    expect(aceHigh.made).toMatchObject({ cat: 0, keys: [14, 13, 9, 7, 4], playsBoard: false });
  });

  it('同花听牌 9 张;已成同花就不再算听牌', () => {
    // 底牌 A♥9♥,公共牌 K♥4♦7♥:四张红心。
    const draw = holdemInsight([card(14, 1), card(9, 1)], [card(13, 1), card(4, 2), card(7, 1)]);
    expect(draw.flushDraw).toEqual({ outs: 9 });
    const made = holdemInsight([card(14, 1), card(9, 1)], [card(13, 1), card(4, 2), card(7, 1), card(2, 1)]);
    expect(made.made).toMatchObject({ cat: 5, keys: [14, 13, 9, 7, 2] });
    expect(made.flushDraw).toBeNull();
  });

  it('两头顺 8 张、卡顺 4 张,A 可作轮子的 1', () => {
    // 底牌 9♠8♥,公共牌 7♦6♣K♠:5 或 10 都成顺。
    expect(holdemInsight([card(9, 0), card(8, 1)], [card(7, 2), card(6, 3), card(13, 0)]).straightDraw).toEqual({ open: true, outs: 8 });
    // 底牌 9♠7♥,公共牌 8♦5♣K♠:只有 6 成顺。
    expect(holdemInsight([card(9, 0), card(7, 1)], [card(8, 2), card(5, 3), card(13, 0)]).straightDraw).toEqual({ open: false, outs: 4 });
    // 底牌 A♠2♥,公共牌 3♦4♣K♠:只有 5 成顺(A 作 1)。
    expect(holdemInsight([card(1, 0), card(2, 1)], [card(3, 2), card(4, 3), card(13, 0)]).straightDraw).toEqual({ open: false, outs: 4 });
  });

  it('已成顺或河牌发完就没有听牌', () => {
    // 底牌 9♠8♥,公共牌 7♦6♣5♠:已经是顺子。
    const straight = holdemInsight([card(9, 0), card(8, 1)], [card(7, 2), card(6, 3), card(5, 0)]);
    expect(straight.made).toMatchObject({ cat: 4, keys: [9] });
    expect(straight.straightDraw).toBeNull();
    // 四张红心但河牌已发:没有下一张可听。
    const river = holdemInsight([card(14, 1), card(9, 1)], [card(13, 1), card(4, 2), card(7, 1), card(2, 3), card(3, 0)]);
    expect(river.flushDraw).toBeNull();
    expect(river.straightDraw).toBeNull();
  });

  it('牌面不足(底牌不够两张或不足 5 张)时什么都不报', () => {
    expect(holdemInsight([], [card(3), card(4), card(13)])).toMatchObject({ made: null, preflop: null, flushDraw: null, straightDraw: null });
    expect(holdemInsight([card(3), card(4)], [])).toMatchObject({ made: null, flushDraw: null, straightDraw: null });
  });
});
