import { describe, expect, it } from 'vitest';
import {
  PRESSURE_SAMPLE_MIN,
  accumulateHoldemPressure,
  emptyHoldemPressureStats,
  holdemPressureOutcome,
  holdemPressured,
} from '../src/holdem-pressure.ts';
import type { HoldemActionRecord, HoldemPressureStats } from '../src/table.ts';

type Seat = 'ai' | 'player';
const move = (phase: HoldemActionRecord['phase'], actor: Seat, action: HoldemActionRecord['action'], amount?: number): HoldemActionRecord =>
  ({ phase, actor, action, ...(amount !== undefined ? { amount } : {}) });
const blinds = [move('preflop', 'player', 'blind', 5), move('preflop', 'ai', 'blind', 10)];
const noMade = (stats: HoldemPressureStats) => stats.made.every((slot) => slot.won + slot.lost + slot.tied === 0);

describe('德州施压结果(纯口径与累计)', () => {
  it('施压只认成功的主动下注/加注:盲注、跟注、过牌、弃牌都不算,没有行动线的旧档视为没施压', () => {
    expect(holdemPressured(undefined, 'ai')).toBe(false);
    expect(holdemPressured([], 'ai')).toBe(false);
    expect(holdemPressured([...blinds, move('preflop', 'player', 'call', 5), move('preflop', 'ai', 'check')], 'ai')).toBe(false);
    expect(holdemPressured([...blinds, move('preflop', 'player', 'call', 5), move('preflop', 'ai', 'raise', 10)], 'ai')).toBe(true);
    expect(holdemPressured([...blinds, move('flop', 'player', 'bet', 20)], 'ai')).toBe(false);
    expect(holdemPressured([...blinds, move('flop', 'player', 'bet', 20)], 'player')).toBe(true);
  });

  it('弃牌局只按输赢定性:对手弃牌记收池,自己弃牌记随后弃牌;只下过盲注的不算,赢家与结束方式对不上不下结论', () => {
    const log = [...blinds, move('preflop', 'player', 'call', 5), move('flop', 'ai', 'bet', 20)];
    expect(holdemPressureOutcome({ log, seat: 'ai', winner: 'ai', by: 'fold' })).toBe('wonByFold');
    expect(holdemPressureOutcome({ log, seat: 'ai', winner: 'player', by: 'fold' })).toBe('foldedLater');
    expect(holdemPressureOutcome({ log: blinds, seat: 'ai', winner: 'ai', by: 'fold' })).toBeNull();
    expect(holdemPressureOutcome({ log, seat: 'ai', winner: 'split', by: 'fold' })).toBeNull();
  });

  it('摊牌局按赢家定性;没施压过的手哪怕赢了也不计', () => {
    const log = [...blinds, move('flop', 'ai', 'bet', 20), move('flop', 'player', 'call', 20)];
    expect(holdemPressureOutcome({ log, seat: 'ai', winner: 'ai', by: 'showdown' })).toBe('showdownWon');
    expect(holdemPressureOutcome({ log, seat: 'ai', winner: 'player', by: 'showdown' })).toBe('showdownLost');
    expect(holdemPressureOutcome({ log, seat: 'ai', winner: 'split', by: 'showdown' })).toBe('showdownTied');
    expect(holdemPressureOutcome({ log: [...blinds, move('preflop', 'player', 'call', 5)], seat: 'ai', winner: 'ai', by: 'showdown' })).toBeNull();
  });

  it('累计返回新对象、不改动传入值;每手只归一类,成牌类别只在摊牌局计数', () => {
    const base = emptyHoldemPressureStats();
    const snapshot = JSON.stringify(base);
    const first = accumulateHoldemPressure(undefined, 'wonByFold');
    expect(first).toEqual({ ...base, hands: 1, wonByFold: 1 });
    // 弃牌局即使传入成牌类别也不进成牌分布。
    const second = accumulateHoldemPressure(first, 'foldedLater', 1);
    expect(second).toMatchObject({ hands: 2, wonByFold: 1, foldedLater: 1 });
    expect(noMade(second)).toBe(true);
    const third = accumulateHoldemPressure(second, 'showdownLost', 0);
    expect(third).toMatchObject({ hands: 3, showdownLost: 1 });
    expect(third.made[0]).toEqual({ won: 0, lost: 1, tied: 0 });
    const fourth = accumulateHoldemPressure(third, 'showdownTied', 1);
    expect(fourth.made[1]).toEqual({ won: 0, lost: 0, tied: 1 });
    const fifth = accumulateHoldemPressure(fourth, 'showdownWon', 8);
    expect(fifth.made[8]).toEqual({ won: 1, lost: 0, tied: 0 });
    expect(fifth).toMatchObject({ hands: 5, wonByFold: 1, foldedLater: 1, showdownWon: 1, showdownLost: 1, showdownTied: 1 });
    // 之前几份统计互不影响。
    expect(first.made[0]).toEqual({ won: 0, lost: 0, tied: 0 });
    expect(JSON.stringify(base)).toBe(snapshot);
  });

  it('非法成牌类别仍计入胜负,只是不进成牌分布', () => {
    const stats = accumulateHoldemPressure(undefined, 'showdownWon', 99);
    expect(stats).toMatchObject({ hands: 1, showdownWon: 1 });
    expect(stats.made).toHaveLength(9);
    expect(noMade(stats)).toBe(true);
  });

  it('存档里的坏计数按 0 起算,累计不中断', () => {
    const corrupt = { hands: 'x', wonByFold: -1, foldedLater: 2.5, showdownWon: NaN, made: 'nope' } as unknown as HoldemPressureStats;
    const stats = accumulateHoldemPressure(corrupt, 'wonByFold');
    expect(stats).toMatchObject({ hands: 1, wonByFold: 1, foldedLater: 0, showdownWon: 0, showdownLost: 0, showdownTied: 0 });
    expect(stats.made).toHaveLength(9);
    const partial = { hands: 3, wonByFold: 2, made: [{ won: 1, lost: 'x' }] } as unknown as HoldemPressureStats;
    const next = accumulateHoldemPressure(partial, 'foldedLater', null);
    expect(next).toMatchObject({ hands: 4, wonByFold: 2, foldedLater: 1, showdownWon: 0, showdownLost: 0, showdownTied: 0 });
    expect(next.made[0]).toEqual({ won: 1, lost: 0, tied: 0 });
    expect(next.made[1]).toEqual({ won: 0, lost: 0, tied: 0 });
  });

  it('小样本门槛与个人档案一致(10 手)', () => {
    expect(PRESSURE_SAMPLE_MIN).toBe(10);
  });
});
