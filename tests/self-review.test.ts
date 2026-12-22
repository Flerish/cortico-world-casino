/** AI 个人牌局档案:近况统计、滚动截断与文件存取。 */
import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SELF_REVIEW_LIMITS,
  addItembReview,
  addOldMaidReview,
  emptySelfReview,
  loadSelfReview,
  saveSelfReview,
  summarizeBlackjackReview,
  summarizeHanafudaReview,
  summarizeHoldemReview,
  summarizeItembReview,
  summarizeOldMaidReview,
  type BlackjackReview,
  type HanafudaReview,
  type HoldemReview,
  type ItembReview,
  type OldMaidReview,
} from '../src/self-review.ts';

describe('AI 个人牌局档案(纯统计与存取)', () => {
  it('21 点近况:决策/一致、最常见偏离与自估校准;窗口只看最近记录', () => {
    const records: BlackjackReview[] = [
      { at: 't3', delta: -50, decisions: 2, matched: 1, deviations: [{ kind: 'hard', total: 16, up: 10, action: 'hit', base: 'surrender', code: 'R' }], estimates: [{ predicted: 0.35, actual: 0 }] },
      { at: 't2', delta: -50, decisions: 1, matched: 0, deviations: [{ kind: 'hard', total: 16, up: 10, action: 'hit', base: 'surrender', code: 'R' }], estimates: [{ predicted: 0.4, actual: 0 }] },
      { at: 't1', delta: 50, decisions: 1, matched: 1, deviations: [], estimates: [{ predicted: 0.7, actual: 1 }] },
    ];
    const all = summarizeBlackjackReview(records)!;
    expect(all).toMatchObject({ hands: 3, decisions: 4, matched: 2 });
    expect(all.topDeviation).toEqual({ kind: 'hard', total: 16, up: 10, action: 'hit', base: 'surrender', code: 'R', count: 2 });
    expect(all.estimate).toEqual({ samples: 3, predictedPct: 48, actualPct: 33, maePct: 35, msePctSquared: 1242, reliable: false,
      buckets: [{ range: '25-49', samples: 2, predictedPct: 38, actualPct: 0 }, { range: '50-74', samples: 1, predictedPct: 70, actualPct: 100 }] });
    const recent = summarizeBlackjackReview(records, 2)!;
    expect(recent).toMatchObject({ hands: 2, decisions: 3, matched: 1 });
    expect(recent.estimate).toEqual({ samples: 2, predictedPct: 38, actualPct: 0, maePct: 38, msePctSquared: 1413, reliable: false,
      buckets: [{ range: '25-49', samples: 2, predictedPct: 38, actualPct: 0 }] });
    // 无偏离、无自估也能汇总
    expect(summarizeBlackjackReview([{ at: 't', delta: 0, decisions: 1, matched: 1, deviations: [], estimates: [] }])).toEqual({ hands: 1, decisions: 1, matched: 1 });
    expect(summarizeBlackjackReview([])).toBeNull();
  });

  it('德州/抽鬼牌/花札/道具版近况:按各自胜负、平局/滚存与净变化口径汇总', () => {
    const holdem: HoldemReview[] = [
      { at: 'a', round: 2, winner: 'ai', by: 'showdown', pot: 200, delta: 100, estimate: { predicted: 0.6, actual: 1 } },
      { at: 'b', round: 1, winner: 'player', by: 'fold', pot: 100, delta: -100 },
      { at: 'c', round: 0, winner: 'split', by: 'showdown', pot: 100, delta: 0, estimate: { predicted: 0.5, actual: 0.5 } },
    ];
    expect(summarizeHoldemReview(holdem)).toEqual({
      hands: 3, wins: 1, splits: 1, losses: 1, net: 0,
      estimate: { samples: 2, predictedPct: 55, actualPct: 75, maePct: 20, msePctSquared: 800, reliable: false,
        buckets: [{ range: '50-74', samples: 2, predictedPct: 55, actualPct: 75 }] },
    });

    const oldmaid: OldMaidReview[] = [
      { at: 'a', winner: 'ai', estimate: { predicted: 0.7, actual: 1 } },
      { at: 'b', winner: 'player' },
    ];
    expect(summarizeOldMaidReview(oldmaid)).toEqual({ games: 2, wins: 1, losses: 1, estimate: { samples: 1, predictedPct: 70, actualPct: 100, maePct: 30, msePctSquared: 900, reliable: false,
      buckets: [{ range: '50-74', samples: 1, predictedPct: 70, actualPct: 100 }] } });

    const hanafuda: HanafudaReview[] = [
      { at: 'a', round: 3, winner: 'ai', aiScore: 5, playerScore: 0, estimate: { predicted: 0.5, actual: 1 } },
      { at: 'b', round: 2, winner: 'draw', aiScore: 0, playerScore: 0, estimate: { predicted: 0.5, actual: 0.5 } },
      { at: 'c', round: 1, winner: 'player', aiScore: 0, playerScore: 6 },
    ];
    expect(summarizeHanafudaReview(hanafuda)).toEqual({
      rounds: 3, wins: 1, draws: 1, losses: 1,
      estimate: { samples: 2, predictedPct: 50, actualPct: 75, maePct: 25, msePctSquared: 1250, reliable: false,
        buckets: [{ range: '50-74', samples: 2, predictedPct: 50, actualPct: 75 }] },
    });

    const itemb: ItembReview[] = [
      { at: 'a', round: 3, winner: 'ai', pot: 30, estimate: { predicted: 0.65, actual: 1 } },
      { at: 'b', round: 2, winner: 'carry', pot: 40 },
      { at: 'c', round: 1, winner: 'player', pot: 10 },
    ];
    expect(summarizeItembReview(itemb)).toEqual({
      rounds: 3, wins: 1, carries: 1, losses: 1,
      estimate: { samples: 1, predictedPct: 65, actualPct: 100, maePct: 35, msePctSquared: 1225, reliable: false,
        buckets: [{ range: '50-74', samples: 1, predictedPct: 65, actualPct: 100 }] },
    });
  });

  it('校验:逐条隔离 null/错类型/缺字段/越界数字,保留后续合法记录并升级版本', () => {
    const dir = mkdtempSync(join(tmpdir(), 'casino-self-review-invalid-'));
    try {
      writeFileSync(join(dir, 'casino-self-review.json'), JSON.stringify({
        version: 1,
        blackjack: [null, { at: 'bad', delta: 0, decisions: 1, matched: 2, deviations: [], estimates: [] }, { at: 'ok', delta: 0, decisions: 1, matched: 1, deviations: [], estimates: [] }],
        holdem: [{ at: 'bad', round: 1, winner: 'ai', by: 'showdown', pot: -1, delta: 0 }, { at: 'ok', round: 1, winner: 'split', by: 'showdown', pot: 10, delta: 0 }],
        oldmaid: [{ at: 'bad', winner: 'ghost' }, { at: 'ok', winner: 'ai' }],
        hanafuda: [{ at: 'bad', round: 1, winner: 'draw', aiScore: -1, playerScore: 0 }, { at: 'ok', round: 1, winner: 'draw', aiScore: 0, playerScore: 0 }],
        itemb: [{ at: 'bad', round: 1, winner: 'carry', pot: 10, estimate: { predicted: 2, actual: 1 } }, { at: 'ok', round: 1, winner: 'carry', pot: 10 }],
      }), 'utf8');
      const archive = loadSelfReview(dir);
      expect(archive.version).toBe(2);
      expect(archive.blackjack[0]!.at).toBe('ok');
      expect(archive.holdem[0]!.at).toBe('ok');
      expect(archive.oldmaid[0]!.at).toBe('ok');
      expect(archive.hanafuda[0]!.at).toBe('ok');
      expect(archive.itemb[0]!.at).toBe('ok');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('评测:MAE/MSE与预测区间校准区分均值相同的样本,少于十次标为不可靠', () => {
    const records: HoldemReview[] = [
      { at: 'a', round: 1, winner: 'ai', by: 'showdown', pot: 10, delta: 0, estimate: { predicted: 0.9, actual: 1 } },
      { at: 'b', round: 1, winner: 'player', by: 'showdown', pot: 10, delta: 0, estimate: { predicted: 0.1, actual: 0 } },
    ];
    expect(summarizeHoldemReview(records)!.estimate).toEqual({
      samples: 2, predictedPct: 50, actualPct: 50, maePct: 10, msePctSquared: 100, reliable: false,
      buckets: [{ range: '0-24', samples: 1, predictedPct: 10, actualPct: 0 }, { range: '75-100', samples: 1, predictedPct: 90, actualPct: 100 }],
    });
  });

  it('存取:缺文件/损坏按空表;写入后原样读回;超出上限截断最新在前', () => {
    const dir = mkdtempSync(join(tmpdir(), 'casino-self-review-'));
    try {
      expect(loadSelfReview(dir)).toEqual(emptySelfReview());
      writeFileSync(join(dir, 'casino-self-review.json'), '{bad', 'utf8');
      expect(loadSelfReview(dir)).toEqual(emptySelfReview());

      const archive = emptySelfReview();
      for (let i = 0; i < SELF_REVIEW_LIMITS.itemb + 2; i++) addItembReview(archive, { at: `t${i}`, round: i, winner: 'ai', pot: 10 });
      expect(archive.itemb).toHaveLength(SELF_REVIEW_LIMITS.itemb);
      expect(archive.itemb[0]!.round).toBe(SELF_REVIEW_LIMITS.itemb + 1);
      addOldMaidReview(archive, { at: 'm', winner: 'player' });
      saveSelfReview(dir, archive);
      expect(loadSelfReview(dir)).toEqual(archive);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
