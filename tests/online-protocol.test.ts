/** 联机协议层单测:自适应轮询热窗。 */
import { describe, expect, it } from 'vitest';
import { computePollDelayMs } from '../src/online-protocol.ts';

describe('自适应轮询热窗(修"一边永远慢半拍")', () => {
  const base = { session: null, invites: [] as Array<{ status: string; at: string }>, lastTrafficAt: 0 };
  it('全空闲 → 配置间隔;会话/撮合/热窗任一成立 → 5 秒快轮', () => {
    const now = Date.now();
    expect(computePollDelayMs({ ...base }, 60000, now)).toBe(60000);
    expect(computePollDelayMs({ ...base, session: {} }, 60000, now)).toBe(5000);
    expect(computePollDelayMs({ ...base, invites: [{ status: 'pending', at: new Date(now).toISOString() }] }, 60000, now)).toBe(5000);
    // 刚收发过(30s 前)→ 仍在 2 分钟热窗内;退出牌局的 ping 对端 5s 内必见
    expect(computePollDelayMs({ ...base, lastTrafficAt: now - 30_000 }, 60000, now)).toBe(5000);
    expect(computePollDelayMs({ ...base, lastTrafficAt: now - 3 * 60_000 }, 60000, now)).toBe(60000);
    // pollMs 小于 5s 时尊重配置
    expect(computePollDelayMs({ ...base, session: {} }, 2000, now)).toBe(2000);
  });
});
