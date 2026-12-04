import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CASINO_DEFAULTS } from '../src/config.ts';
import { CasinoWorld, type OnlineSessionShape } from '../src/world.ts';
import { parseOnlineMessage, type OnlineMessage } from '../src/online-protocol.ts';
import type { StarpostPost } from '../src/starpost-client.ts';
import { FakeHost } from './helpers/fake-host.ts';

const me = '12345';
const peer = '67890';
const ok = (result: unknown = {}) => ({ status: 200, body: { ok: true, result } });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

describe('星邮挂载与交接可靠性', () => {
  const worlds: CasinoWorld[] = [];
  const dirs: string[] = [];
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(async () => {
    for (const world of worlds.splice(0)) await world.stop();
    vi.useRealTimers();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function mount(route: (action: string, args: Record<string, any>) => ReturnType<StarpostPost> | ReturnType<typeof ok>, pollMs = 0, botId = me) {
    const dir = mkdtempSync(join(tmpdir(), 'casino-online-reliability-'));
    dirs.push(dir);
    const world = new CasinoWorld({ cfg: { ...CASINO_DEFAULTS, proactiveInvite: false, starpostEnabled: true, starpostBotId: botId, starpostToken: 't'.repeat(32), starpostServer: 'https://sp.example', starpostPollMs: pollMs }, dataDir: dir, botDir: dir, timezone: 'UTC', starpostPost: async (_url, body) => {
      const { action, args } = body as { action: string; args: Record<string, any> };
      return route(action, args);
    } });
    worlds.push(world);
    const internal = world as unknown as {
      starpost: { session: OnlineSessionShape | null; lastError: string | null; peerPresence: Record<string, unknown> };
      starpostPoll(): Promise<void>;
      handleOnlineMessage(sender: string, msg: OnlineMessage, at: string): Promise<void>;
      openBankerSession(target: string, game: 'blackjack'): Promise<OnlineSessionShape>;
      bankHandoff(): Promise<void>;
    };
    return { world, internal, receive: (text: string, sender = peer) => internal.handleOnlineMessage(sender, parseOnlineMessage(text)!, new Date().toISOString()) };
  }

  it('旧挂载的验证返回后不启动轮询或心跳', async () => {
    const snapshot = deferred<ReturnType<typeof ok>>();
    const calls: string[] = [];
    const { world } = mount((action) => {
      calls.push(action);
      return action === 'snapshot' ? snapshot.promise : ok({ conversations: [] });
    }, 1000);
    await world.start(new FakeHost());
    await world.stop();
    snapshot.resolve(ok({ botId: me }));
    await vi.advanceTimersByTimeAsync(140_000);
    expect(calls).toEqual(['snapshot']);
  });

  it('在途旧历史响应不会生成事件或重启旧轮询链', async () => {
    const history = deferred<ReturnType<typeof ok>>();
    const oldHistoryRequested = deferred<void>();
    let started = 0;
    let peeks = 0;
    const { world, internal } = mount((action) => {
      if (action === 'snapshot') { started++; return ok({ botId: me }); }
      if (action === 'chat.history') { oldHistoryRequested.resolve(); return history.promise; }
      if (action === 'inbox.peek') { peeks++; return ok({ conversations: started === 1 ? [{ kind: 'private', target: peer, latestCursor: 1 }] : [] }); }
      return ok();
    }, 1000);
    await world.start(new FakeHost());
    await oldHistoryRequested.promise;
    await world.stop();
    const host = new FakeHost();
    await world.start(host);
    history.resolve(ok({ messages: [{ id: 'old', cursor: 1, sender: peer, text: '@casino start blackjack' }] }));
    await vi.advanceTimersByTimeAsync(2100);
    expect(internal.starpost.session).toBeNull();
    expect(host.events).toHaveLength(0);
    expect(peeks).toBe(4); // 两次首轮 + 当前挂载的两次周期轮询
  });

  it('旧心跳在首个发送落地后不再访问其他好友', async () => {
    const inFlight = deferred<ReturnType<typeof ok>>();
    const sent: string[] = [];
    const { world } = mount((action, args) => {
      if (action === 'snapshot') return ok({ botId: me, friendProfiles: [{ id: peer, accountType: 'bot' }, { id: '33333', accountType: 'bot' }] });
      if (action === 'message.send') { sent.push(args.target); return inFlight.promise; }
      return ok({ conversations: [] });
    });
    await world.start(new FakeHost());
    await vi.advanceTimersByTimeAsync(15_000);
    expect(sent).toEqual([peer]);
    await world.stop();
    inFlight.resolve(ok());
    await vi.advanceTimersByTimeAsync(130_000);
    expect(sent).toEqual([peer]);
  });

  it('心跳不能续会话，第三方不能 stop；客座长休结束后保留完整等待窗', async () => {
    const { world, internal, receive } = mount((action) => action === 'snapshot' ? ok({ botId: me }) : ok({ conversations: [] }));
    await world.start(new FakeHost());
    await vi.advanceTimersByTimeAsync(0);
    await receive(`@casino start blackjack chips=${peer}:1000,${me}:1000`);
    const session = internal.starpost.session!;
    await receive('@casino stop reason=unrelated', '33333');
    expect(internal.starpost.session).toBe(session);
    await receive('@casino rest minutes=30');
    const deadline = session.restUntil;
    expect(deadline).toBe(Date.now() + 30 * 60_000);
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    await receive('@casino rest minutes=30');
    expect(session.restUntil).toBe(deadline);
    await internal.starpostPoll();
    expect(internal.starpost.session).toBe(session);
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    await receive('@casino pong ingame=1 v=2');
    await internal.starpostPoll();
    expect(internal.starpost.session).toBeNull();
  });

  it.each([false, true])('换庄发送失败时不盲重发或夺回庄家（已送达=%s）', async (delivered) => {
    const hostA = new FakeHost();
    const hostB = new FakeHost();
    const sent: string[] = [];
    const a = mount(async (action, args) => {
      if (action === 'snapshot') return ok({ botId: me });
      if (action !== 'message.send') return ok({ conversations: [] });
      sent.push(args.text);
      if (args.text.startsWith('@casino handoff')) {
        if (delivered) await b.receive(args.text, me);
        throw new Error('发送超时');
      }
      await b.receive(args.text, me);
      return ok();
    });
    const b = mount((action) => action === 'snapshot' ? ok({ botId: peer }) : ok({ conversations: [] }), 0, peer);
    await a.world.start(hostA);
    await b.world.start(hostB);
    const session = await a.internal.openBankerSession(peer, 'blackjack');
    session.handsTotal = 1;
    await a.internal.bankHandoff();
    expect(a.internal.starpost.session).toBeNull();
    expect(b.internal.starpost.session).toBeNull();
    expect(sent.filter((text) => text.startsWith('@casino handoff'))).toHaveLength(1);
    expect(sent.some((text) => text.startsWith('@casino stop'))).toBe(true);
    expect(hostB.events.some((e) => e.text.includes('庄家轮换到你'))).toBe(delivered);
  });

  it('v1 对端的无手数交接在第二次轮换仍被接受（v2 严格去重不误伤旧版）', async () => {
    const { world, internal, receive } = mount((action) => action === 'snapshot' ? ok({ botId: me }) : ok({ conversations: [] }));
    await world.start(new FakeHost());
    await receive(`@casino start blackjack chips=${peer}:1000,${me}:1000`);
    const chips1 = `chips=${peer}:1010,${me}:990`;
    await receive(`@casino handoff ${chips1}`); // 首轮：无 hands，旧规则也接受
    const session = internal.starpost.session!;
    expect(session.bank).toBe(me);
    expect(session.handsTotal).toBe(1);
    // 模拟又一轮庄家轮换后对方（v1，不带版本也不带手数）再次交接
    session.bank = peer;
    await receive(`@casino handoff chips=${peer}:1020,${me}:980`);
    expect(session.bank).toBe(me);
    expect(session.handsTotal).toBe(2);
    // 已探明 v2 的对端则严格要求 hands = 手数+1
    await receive(`@casino ping ingame=1 v=2`);
    session.bank = peer;
    await receive(`@casino handoff chips=${peer}:1030,${me}:970 hands=2`); // 迟到重放：v2 下拒绝
    expect(session.bank).toBe(peer);
    await receive(`@casino handoff chips=${peer}:1030,${me}:970 hands=3`);
    expect(session.bank).toBe(me);
    expect(session.handsTotal).toBe(3);
  });

  it('重新成为客座后忽略旧手数的重复换庄', async () => {
    const { world, internal, receive } = mount((action) => action === 'snapshot' ? ok({ botId: me }) : ok({ conversations: [] }));
    await world.start(new FakeHost());
    await receive(`@casino start blackjack chips=${peer}:1000,${me}:1000`);
    const first = `@casino handoff chips=${peer}:1010,${me}:990 hands=1`;
    await receive(first);
    const session = internal.starpost.session!;
    expect(session.bank).toBe(me);
    session.handsTotal = 2;
    await internal.bankHandoff();
    await receive(first);
    expect(session.bank).toBe(peer);
    expect(session.handsTotal).toBe(2);
    await receive(`@casino handoff chips=${peer}:1020,${me}:980 hands=3`);
    expect(session.bank).toBe(me);
    expect(session.handsTotal).toBe(3);
  });
});
