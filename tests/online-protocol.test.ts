/** 联机协议层单测:自适应轮询热窗。 */
import { describe, expect, it } from 'vitest';
import { computePollDelayMs, presencePingDue, PRESENCE_LIVE_MS, PRESENCE_PROBE_MS } from '../src/online-protocol.ts';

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

describe('presence 心跳离线挂起(修"对方下线了还在发消息")', () => {
  it('10 分钟内有过往来 → 每拍都 ping;超时 → 只在 30 分钟探针到点时发', () => {
    const now = Date.now();
    // 活跃对端(5 分钟前有消息):放行
    expect(presencePingDue(now, now - 5 * 60_000, 0)).toBe(true);
    // 离线对端(40 分钟没动静)且 10 分钟前刚探针过:挂起
    expect(presencePingDue(now, now - 40 * 60_000, now - 10 * 60_000)).toBe(false);
    // 离线对端探针到期(30 分钟):兜底放行
    expect(presencePingDue(now, now - 40 * 60_000, now - PRESENCE_PROBE_MS)).toBe(true);
    // 从没往来也从没探针:首枚探针放行(双机同重启不死锁)
    expect(presencePingDue(now, 0, 0)).toBe(true);
    expect(PRESENCE_LIVE_MS).toBe(10 * 60_000);
  });
});
