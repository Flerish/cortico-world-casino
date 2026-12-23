/**
 * 联机观战视角回归:每个玩家只看到"自己庄/闲身份"能看到的牌面。
 * 席位约定统一为——'player' 位 = 本机(面板下方"我"席),'ai' 位 = 远程对手。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { RemoteBlackjack } from '../src/remote-blackjack.ts';
import { RemoteOldMaid } from '../src/remote-oldmaid.ts';
import { RemoteHanafuda } from '../src/remote-hanafuda.ts';
import { parseOnlineMessage, type OnlineMessage } from '../src/online-protocol.ts';
import { RemoteHoldem } from '../src/remote-holdem.ts';
import { formatCard } from '../src/cards.ts';
import { CasinoWorld } from '../src/world.ts';
import { CASINO } from '../src/definition.ts';
import { fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import { FakeHost } from './helpers/fake-host.ts';
import type { StarpostPost } from '../src/starpost-client.ts';

const ME = '12345';
const PEER = '67890';

const post: StarpostPost = async (_url, body) => {
  const action = (body as { action?: string })?.action;
  if (action === 'snapshot') return { status: 200, body: { ok: true, result: { botId: ME, friends: [] } } };
  return { status: 200, body: { ok: true, result: {} } };
};

async function makeWorld(scratchDir: string): Promise<CasinoWorld> {
  const ctx = fakeWorldContext(CASINO, { scratchDir });
  Object.assign(ctx.cfg, {
    dealDelayMs: 0,
    starpostEnabled: true,
    starpostBotId: ME,
    starpostToken: 't'.repeat(32),
    starpostServer: 'https://sp.example',
  });
  const world = new CasinoWorld({ cfg: ctx.cfg, timezone: 'Asia/Shanghai', dataDir: ctx.dataDir, botDir: ctx.botDir, rng: () => 0, starpostPost: post });
  await world.start(new FakeHost());
  await new Promise((r) => setTimeout(r, 5));
  return world;
}

interface SpecWorld {
  starpost: { session: unknown };
  spectateSnapshot: () => { state: string; snapshot: Record<string, any> };
}

function view(world: CasinoWorld): Record<string, any> {
  return (world as unknown as SpecWorld).spectateSnapshot().snapshot;
}

function setSession(world: CasinoWorld, session: unknown): void {
  (world as unknown as SpecWorld).starpost.session = session;
}

function baseSession(game: string, extra: Record<string, unknown>): Record<string, unknown> {
  return {
    game,
    peer: PEER,
    chips: { [ME]: 500, [PEER]: 500 },
    bank: ME,
    engine: null,
    timers: [],
    handsTotal: 0,
    lastState: null,
    lastSettle: null,
    lastIncomingAt: Date.now(),
    ...extra,
  };
}

/** 4 张牌:闲家 10+10=20,庄家 10+7=17(双方都非自然黑杰克)。发牌从堆尾取:闲家两张、庄家两张。 */
const bjDeck = [
  { rank: 10, suit: 0 }, { rank: 7, suit: 2 },
  { rank: 10, suit: 1 }, { rank: 10, suit: 3 },
];

let scratchDir = '';
beforeEach(() => {
  scratchDir = join(tmpdir(), `casino-spectate-${process.pid}-${Math.random().toString(36).slice(2)}`);
});

// 两端各自使用本机 ID，把庄家实际发出的协议行交给另一端解析。
async function pair(game: string, engine: RemoteBlackjack | RemoteOldMaid | RemoteHoldem | RemoteHanafuda) {
  const bank = await makeWorld(scratchDir);
  const guest = await makeWorld(scratchDir + '-guest');
  const sent: string[] = [], replies: string[] = [];
  const host = baseSession(game, { engine });
  setSession(bank, host);
  setSession(guest, baseSession(game, { peer: ME }));
  Object.assign(bank, { onlineSend: async (_: string, line: string) => { sent.push(line); } });
  Object.assign(guest, { myBotId: () => PEER, onlineSend: async (_: string, line: string) => { replies.push(line); } });
  const deliver = (world: CasinoWorld, line: string) => {
    const msg = parseOnlineMessage(line);
    expect(msg).not.toBeNull();
    return (world as unknown as { handleOnlineMessage(peer: string, msg: OnlineMessage, at: string): Promise<void> })
      .handleOnlineMessage(world === bank ? PEER : ME, msg!, new Date().toISOString());
  };
  const client = (guest as any).starpost.client;
  client.sendPrivate = async (_: string, line: string) => { replies.push(line); };
  const tool = async (world: CasinoWorld, args: Record<string, unknown>) =>
    JSON.parse(await (world as any).handleTool('casino_online', args));
  return { bank, guest, host, sent, replies, tool,
    receive: (line = sent.at(-1)!) => deliver(guest, line),
    act: (line: string) => deliver(bank, `@casino act ${line}`),
    close: async () => { await guest.stop(); await bank.stop(); } };
}

describe('联机决策与终局同步', () => {
  it('德州联机两端按本机视角展示参考，旧端缺字段仍可行动', async () => {
    const hd = new RemoteHoldem({ bigBlind: 10, bankChips: 500, playerChips: 300, streetCap: 50 });
    const p = await pair('holdem', hd);
    const bankEvents: string[] = [], guestEvents: string[] = [], waitingEvents: string[] = [];
    Object.assign(p.bank, { onlineEvent: (_: string, __: string, text: string) => bankEvents.push(text) });
    Object.assign(p.guest, {
      onlineEvent: (_: string, __: string, text: string) => guestEvents.push(text),
      onlineEventSilent: (_: string, __: string, text: string) => waitingEvents.push(text),
    });
    try {
      await p.bank['bankDealHand']();
      expect(bankEvents.at(-1)).toContain('15:5');
      expect(bankEvents.at(-1)).toContain('SPR 14.50');
      expect(bankEvents.at(-1)).toContain('raise 到 20（本街总额，本次再付 15');
      await p.receive();
      expect(guestEvents).toHaveLength(0);
      expect(waitingEvents).toHaveLength(1);
      expect(waitingEvents[0]).not.toMatch(/SPR|底池赔率|尺度/);

      const step = (await p.tool(p.bank, { action: 'state' })).step;
      expect((await p.tool(p.bank, { action: 'act', act: 'raise', amount: 20, step })).error).toBeUndefined();
      const guestTurn = p.sent.at(-1)!;
      // The reference stays in model-facing text, never in wire state.
      expect(guestTurn).not.toMatch(/SPR|底池赔率|尺度/);
      expect(parseOnlineMessage(guestTurn)?.kv).toMatchObject({
        turn: 'you', hole: hd.state!.hole.player.map(formatCard).join(','),
      });
      expect(guestTurn).not.toContain(hd.state!.hole.bank.map(formatCard).join(','));
      await p.receive(guestTurn);
      expect(guestEvents).toHaveLength(1);
      expect(guestEvents[0]).toContain('30:10');
      expect(guestEvents[0]).toContain('SPR 7.00');
      expect(guestEvents[0]).not.toContain('1 池 raise');

      setSession(p.guest, baseSession('holdem', { peer: ME }));
      await p.receive(guestTurn.replace(/ myCommitted=\d+/, ''));
      expect(guestEvents).toHaveLength(2);
      const legacy = guestEvents[1]!;
      expect(legacy).toContain('call(跟注 10)');
      expect(legacy).not.toMatch(/SPR|底池赔率|尺度/);
      const legacyStep = (await p.tool(p.guest, { action: 'state' })).step;
      expect((await p.tool(p.guest, { action: 'act', act: 'call', step: legacyStep })).sent).toBe(true);
    } finally { await p.close(); }
  });

  it('21 点重复状态只请求一次，重复和迟到的回复不再要牌，下一次合法要牌仍有效', async () => {
    const bj = new RemoteBlackjack({ bankChips: 500, playerChips: 500, minBet: 10, maxBet: 100, dealerHitsSoft17: false,
      deck: [5, 2, 9, 8, 3, 4].map((rank, i) => ({ rank, suit: i % 4 })) });
    const p = await pair('blackjack', bj);
    const events: string[] = [];
    Object.assign(p.guest, { onlineEvent: (_: string, __: string, text: string) => events.push(text) });
    try {
      expect((await p.tool(p.bank, { action: 'act', act: 'bet', amount: 20 })).error).toBeTruthy();
      expect(bj.phase).toBe('awaitBet');
      await (p.bank as any).bankDealHand();
      const opening = p.sent.at(-1)!;
      expect(opening).toContain('trail=1.0');
      await p.receive(opening); await p.receive(opening);
      expect(events).toHaveLength(1);
      events.length = 0;
      await p.act('bet 20'); await p.receive(); await p.receive(); await p.receive(opening);
      expect(events).toHaveLength(1);
      const step = events[0]!.match(/step="([\d.]+)"/)![1];
      const hit = (s?: string) => p.tool(p.guest, { action: 'act', act: 'hit', step: s });
      expect((await hit()).error).toBeTruthy();
      expect((await hit(step)).sent).toBe(true);
      expect((await hit(step)).error).toBeTruthy();
      await p.act(p.replies[0]!.slice('@casino act '.length)); await p.receive();
      expect((await hit(step)).error).toBeTruthy();
      expect(bj.hand!.playerCards).toHaveLength(3);
      expect(p.replies).toHaveLength(1);
      const next = events[1]!.match(/step="([\d.]+)"/)![1];
      expect((await hit(next)).sent).toBe(true);
      await p.act(p.replies[1]!.slice('@casino act '.length));
      expect(bj.hand!.playerCards).toHaveLength(4);
    } finally { await p.close(); }
  });

  it('旧版不带流水时仍按原协议发送，被拒后可用新请求重试', async () => {
    const p = await pair('blackjack', new RemoteBlackjack({ bankChips: 500, playerChips: 500, minBet: 10, maxBet: 100, dealerHitsSoft17: false, deck: bjDeck }));
    try {
      await p.receive('@casino hand');
      const bet = (step: string, amount: number) => p.tool(p.guest, { action: 'act', act: 'bet', amount, step });
      const first = (await p.tool(p.guest, { action: 'state' })).step;
      expect((await bet(first, 1)).sent).toBe(true);
      await p.act('bet 1'); await p.receive();
      const retry = (await p.tool(p.guest, { action: 'state' })).step;
      expect(retry).not.toBe(first);
      expect((await bet(first, 20)).error).toBeTruthy();
      expect((await bet(retry, 20)).sent).toBe(true);
      expect(p.replies).toEqual(['@casino act bet 1', '@casino act bet 20']);
    } finally { await p.close(); }
  });

  it('第三手两端事件、动态和终局账本一致，兼容旧版引擎的局号', async () => {
    const bj = new RemoteBlackjack({ bankChips: 500, playerChips: 500, minBet: 10, maxBet: 100, dealerHitsSoft17: false, deck: bjDeck });
    const p = await pair('blackjack', bj);
    const events: string[] = [];
    Object.assign(p.guest, { onlineEvent: (_: string, __: string, text: string) => events.push(text) });
    try {
      p.host.handsTotal = 2;
      (p.guest as any).starpost.session.handsTotal = 2;
      await p.act('bet 20'); await p.receive(); await p.act('stand');
      expect(p.sent.at(-1)).toContain('hands=3');
      await p.receive(p.sent.at(-1)!.replace('hands=3', 'hands=1'));
      expect(events.at(-1)).toContain('第 3 手');
      expect(view(p.guest)).toMatchObject({ round: 3, player: { chips: 520 }, ai: { chips: 480 } });
      expect(view(p.bank)).toMatchObject({ round: 3, player: { chips: 480 }, ai: { chips: 520 } });
      expect((await p.tool(p.guest, { action: 'state' })).hands).toBe(3);
    } finally { await p.close(); }
  });

  it('庄家不能代抽鬼牌，德州非法过牌不返回成功，合法跟注后大盲可加注', async () => {
    const om = await pair('oldmaid', new RemoteOldMaid({ bankChips: 500, playerChips: 500, stake: 10 }));
    try { expect((await om.tool(om.bank, { action: 'act', act: 'draw' })).error).toBeTruthy(); }
    finally { await om.close(); }
    const hd = new RemoteHoldem({ bigBlind: 10, bankChips: 500, playerChips: 500, streetCap: 100 });
    const p = await pair('holdem', hd);
    const prompts: string[] = [];
    Object.assign(p.guest, { onlineEvent: (_: string, __: string, text: string) => prompts.push(text) });
    try {
      await (p.bank as any).bankDealHand();
      const { step } = await p.tool(p.bank, { action: 'state' });
      expect(step).toBeTruthy();
      expect((await p.tool(p.bank, { action: 'act', act: 'check', step })).error).toBeTruthy();
      expect((await p.tool(p.bank, { action: 'act', act: 'call', step })).applied).toBe(true);
      await p.receive();
      expect(prompts.at(-1)).toContain('raise X');
      expect(prompts.at(-1)).not.toContain('bet X');
    } finally { await p.close(); }
  });

  it('零筹码换庄时结束会话，不再发牌和二次结算', async () => {
    const p = await pair('holdem', new RemoteHoldem({ bigBlind: 10, bankChips: 500, playerChips: 500 }));
    try {
      await p.receive(`@casino handoff chips=${ME}:1000,${PEER}:0 hands=1`);
      expect((await p.tool(p.guest, { action: 'state' })).state).toBe('idle');
      expect(p.replies.some(line => line.startsWith('@casino settle'))).toBe(false);
    } finally { await p.close(); }
  });
});

describe('观战公开动态', () => {
  it('德州只记成功动作和本街金额，重发与换庄不颠倒旧视角', async () => {
    const hd = new RemoteHoldem({ bigBlind: 10, bankChips: 500, playerChips: 500 });
    hd.startHand();
    const p = await pair('holdem', hd);
    try {
      const api = p.bank as unknown as {
        bankApplyHoldemAct(s: unknown, e: RemoteHoldem, act: string, amount: string | undefined, at: string, who: 'bank'): Promise<void>;
        bankHandoff(): Promise<void>;
      };
      const local = (act: string, amount?: string) => api.bankApplyHoldemAct(p.host, hd, act, amount, new Date().toISOString(), 'bank');
      await local('check');
      expect(view(p.bank).activity ?? []).toEqual([]);
      const initial = structuredClone(hd.state);
      for (const raw of ['30.9', '3e1', '0x1e', '9007199254740993']) {
        await local('raise', raw);
        expect(hd.state).toEqual(initial);
        expect(view(p.bank).activity ?? []).toEqual([]);
      }
      await local('raise', '30');
      const first = p.sent.at(-1)!;
      await p.receive(); await p.receive();
      expect(view(p.guest).activity).toEqual([{ round: 1, self: false, action: 'raise', amount: 30, street: 'preflop' }]);
      await p.act('call'); await p.receive();
      await p.receive(first);
      expect(view(p.guest).activity.at(-1)).toEqual({ round: 1, self: true, action: 'call', street: 'preflop' });
      await p.act('bet 40'); await p.receive();
      await local('fold'); await p.receive();
      expect(view(p.guest).aiCards).toBeNull();
      expect(view(p.guest).activity.map((m: any) => m.action)).toEqual(['raise', 'call', 'bet', 'fold', 'win']);
      expect(view(p.guest).activity.at(-2).street).toBe('flop');
      expect(JSON.stringify(view(p.guest).activity)).not.toMatch(/[♠♥♦♣]/);
      const history = view(p.bank).activity;
      await api.bankHandoff(); await p.receive();
      expect(view(p.bank).activity).toEqual(history);
      expect(view(p.guest).activity[0].self).toBe(false);
      await p.receive(first);
      expect(view(p.guest).activity).toHaveLength(5);
    } finally { await p.close(); }
  });

  it('21 点旧消息照常显示，异常流水不进入面板，重复结算只记一次', async () => {
    const bj = new RemoteBlackjack({ bankChips: 500, playerChips: 500, minBet: 10, maxBet: 100, dealerHitsSoft17: false, deck: bjDeck });
    const p = await pair('blackjack', bj);
    try {
      await p.receive('@casino state bet=10 cards=♣4,♦3');
      await p.receive('@casino state bet=10 cards=♣4,♦3 trail=1.1,p:hit:♠K:');
      expect(view(p.guest).activity ?? []).toEqual([]);
      await p.act('bet 20'); await p.receive();
      expect(view(p.guest).activity).toEqual([{ round: 1, self: true, action: 'bet', amount: 20 }]);
      await p.act('stand'); await p.receive(); await p.receive();
      expect(view(p.guest).activity.map((m: any) => m.action)).toEqual(['bet', 'stand', 'win']);
    } finally { await p.close(); }
  });

  it('花札不经过最后一帧 state 直接流局时，客座牌面仍与引擎相同', async () => {
    let k = 11;
    const hf = new RemoteHanafuda({ bankChips: 500, playerChips: 500,
      rng: () => (k = (Math.imul(k, 1664525) + 1013904223) >>> 0) / 4294967296 });
    hf.startHand();
    const p = await pair('hanafuda', hf);
    try {
      const st = hf.state!;
      let before: string[] = [];
      for (let i = 0; i < 70 && !st.done; i++) {
        before = hf.stateParts();
        const bank = (st.pickOwner ?? st.turn) === 'bank';
        if (st.pickOwner) bank ? hf.bankPickAt(0) : hf.playerPick(0);
        else if (st.phase === 'decide') bank ? hf.bankKoikoi() : hf.playerKoikoi();
        else bank ? hf.bankPlay(0) : hf.playerPlay(0);
      }
      expect(st.done).toBe(true);
      await p.receive(`@casino state ${before.join(' ')}`);
      await p.receive(`@casino settle ${hf.settleParts()!.join(' ')}`);
      const v = view(p.guest);
      expect(v.handCards).toHaveLength(0);
      expect(v.aiHandCount).toBe(0);
      expect(v.deckCount).toBe(8);
      expect(v.fieldCards).toHaveLength(st.field.length);
      expect(v.aiCollect).toEqual(view(p.bank).playerCollect);
      expect(v.playerCollect).toEqual(view(p.bank).aiCollect);
      expect(v.aiCards).toBeUndefined();
    } finally { await p.close(); }
  });

  it('花札末手喊继续按收手记，结算后的桌面和动态仍是同一局', async () => {
    const hf = new RemoteHanafuda({ bankChips: 500, playerChips: 500, rng: () => 0 });
    hf.startHand();
    Object.assign(hf.state!, { playerHand: [], phase: 'decide', turn: 'player', playerScore: 5 });
    hf.state!.playerCollect.light = [1, 3, 8].map(rank => ({ rank, suit: 0, id: 0 }));
    const p = await pair('hanafuda', hf);
    try {
      await p.act('koikoi'); await p.receive();
      expect(p.host.handsTotal).toBe(1);
      for (const world of [p.bank, p.guest]) {
        expect(view(world).round).toBe(1);
        expect(view(world).activity[0]).toMatchObject({ round: 1, action: 'yame' });
        expect(view(world).activity.at(-1)).toMatchObject({ round: 1, action: 'win' });
      }
    } finally { await p.close(); }
  });

  it('花札出牌序号不进入动态', async () => {
    const hf = new RemoteHanafuda({ bankChips: 500, playerChips: 500, rng: () => 0 });
    hf.startHand();
    const p = await pair('hanafuda', hf);
    try {
      await p.act('play 3'); await p.receive();
      expect(view(p.guest).activity).toEqual([{ round: 1, self: true, action: 'play' }]);
      expect(view(p.bank).activity).toEqual([{ round: 1, self: false, action: 'play' }]);
    } finally { await p.close(); }
  });

  it('正常回抽可反复拿到同一张牌，重发同一步不多抽，动态只留最近 12 条', async () => {
    // 庄家有落单的 3，双方每次都取末张，回抽后牌面和之前完全相同。
    const om = new RemoteOldMaid({ bankChips: 500, playerChips: 500, stake: 10, rng: () => 0.99, deck: [
      { rank: 4, suit: 0 }, { rank: 3, suit: 0 }, { rank: 4, suit: 1 }, { rank: 2, suit: 1 },
      { rank: 2, suit: 0 }, { rank: 1, suit: 1 }, { rank: 1, suit: 0 }, { rank: 3, suit: 1 },
    ] });
    const p = await pair('oldmaid', om);
    try {
      await (p.bank as unknown as { bankDealHand(): Promise<void> }).bankDealHand();
      await p.receive();
      expect(view(p.guest).playerCards).toHaveLength(2);
      expect(view(p.guest).hiddenCard).toBeNull();
      for (let i = 0; i < 9; i++) {
        const draw = p.replies.at(-1)!.slice('@casino act '.length);
        await p.act(draw); await p.act(draw);
        expect(p.sent).toHaveLength(i + 2);
        await p.receive();
        const rows = view(p.guest).activity;
        expect(rows).toHaveLength(Math.min(12, 2 * (i + 1)));
        expect(rows.at(-2)).toEqual({ round: 1, self: true, action: 'draw' });
        expect(rows.at(-1)).toEqual({ round: 1, self: false, action: 'draw' });
        expect(view(p.bank).activity).toHaveLength(rows.length);
      }
      expect(p.host.moveSeq).toBe(18);
      expect(view(p.bank).hiddenCard).toBeNull();
    } finally { await p.close(); }
  });

  it('客座成对空手后直接结算，重复抽牌不再回抽、拒绝或划账', async () => {
    // 从尾部发牌，藏 ♣7，客座弃初始一对 2 后余 ♠5，庄家余 ♥5、♠7。
    const om = new RemoteOldMaid({ bankChips: 500, playerChips: 500, stake: 10, rng: () => 0, deck: [
      { rank: 2, suit: 1 }, { rank: 7, suit: 0 }, { rank: 2, suit: 0 },
      { rank: 5, suit: 1 }, { rank: 5, suit: 0 }, { rank: 7, suit: 2 },
    ] });
    om.startHand();
    expect(om.phase).toBe('player');
    const p = await pair('oldmaid', om);
    try {
      await p.act('draw');
      expect(p.sent[0]).toMatch(/^@casino settle /);
      await p.act('draw');
      expect(p.sent).toHaveLength(1);
      expect(p.host.handsTotal).toBe(1);
      expect(om.chips).toEqual({ bank: 490, player: 510 });
      await p.receive(); await p.receive();
      expect(view(p.guest)).toMatchObject({ playerCards: [], aiHandCount: 1, spectateResult: 'win', hiddenCard: '♣7' });
      expect(view(p.guest).activity).toEqual([{ round: 1, self: true, action: 'pair' }, { round: 1, self: true, action: 'win' }]);
      expect(view(p.bank).activity).toEqual([{ round: 1, self: false, action: 'pair' }, { round: 1, self: false, action: 'win' }]);
    } finally { await p.close(); }
  });
});

describe('联机 21 点:按庄/闲身份看牌', () => {
  it('本机坐庄:自己占"我"席,看得到自己暗牌与闲家明牌,不可见信息不反向泄露', async () => {
    const world = await makeWorld(scratchDir);
    const bj = new RemoteBlackjack({ bankChips: 500, playerChips: 500, minBet: 10, maxBet: 100, dealerHitsSoft17: false, deck: bjDeck });
    bj.startHand(10);
    setSession(world, baseSession('blackjack', { bank: ME, engine: bj }));

    const snap = view(world);
    expect(snap.aiRole).toBe('player'); // 本机(我)坐庄,面板上席标「我」
    expect(snap.player.chips).toBe(500); // 下席「我」拿到的是本机筹码
    expect(snap.hands[0].cards).toEqual(['♦10', '♥10']); // 闲家(对端)明牌,按规则公开
    expect(snap.dealerCards.length).toBe(1); // 庄家暗牌进行中仍盖着
    expect(snap.holeCount).toBe(1);
    await world.stop();
  });

  it('本机是闲家:只看到自己的牌与庄家明牌,看不到庄家暗牌', async () => {
    const world = await makeWorld(scratchDir);
    setSession(world, baseSession('blackjack', {
      bank: PEER,
      engine: null,
      lastState: { total: '20', dealerUp: '10', up: '♦10', bet: '10', cards: '♥10,♠10', actions: 'hit,stand' },
    }));

    const snap = view(world);
    expect(snap.aiRole).toBe('dealer'); // 对方坐庄,面板上席标「对方」
    expect(snap.hands[0].cards).toEqual(['♥10', '♠10']); // 自己的暗牌自己是知道的
    expect(snap.dealerCards).toEqual(['♦10']); // 庄家只有明牌
    expect(snap.dealerTotal).toBeNull(); // 暗牌点数不泄
    expect(snap.holeCount).toBe(1); // 面板要按张数画出那张盖着的暗牌(修前恒 0,庄家席只显示一张牌)
    await world.stop();
  });

  it('客座仅收到自然黑杰克结算时也有完整牌面、点数和下注', async () => {
    const world = await makeWorld(scratchDir);
    try {
      const deck = [...bjDeck.slice(0, 2), { rank: 13, suit: 1 }, { rank: 1, suit: 3 }];
      const bj = new RemoteBlackjack({ bankChips: 500, playerChips: 500, minBet: 10, maxBet: 100, dealerHitsSoft17: false, deck });
      bj.startHand(20);
      expect(bj.phase).toBe('done');
      const lastSettle = Object.fromEntries(bj.settleParts()!.map((part) => part.split('=')));
      setSession(world, baseSession('blackjack', { bank: PEER, handsTotal: 2, lastSettle }));
      expect(view(world)).toMatchObject({
        phase: 'settled', round: 3, bet: 20, holeRevealed: true, dealerTotal: 17,
        hands: [{ cards: ['♦A', '♥K'], total: 21, bet: 20, outcome: 'win', active: false }],
        lastResult: { round: 3, bet: 20, delta: 30, dealerCards: ['♣7', '♠10'], hands: [{ cards: ['♦A', '♥K'], bet: 20 }] },
      });
    } finally { await world.stop(); }
  });

  it('客座加倍结算覆写旧牌面和下注，旧版结算仍回退至局中快照', async () => {
    const world = await makeWorld(scratchDir);
    try {
      const deck = [{ rank: 13, suit: 1 }, ...bjDeck.slice(0, 2), { rank: 5, suit: 1 }, { rank: 6, suit: 3 }];
      const bj = new RemoteBlackjack({ bankChips: 500, playerChips: 500, minBet: 10, maxBet: 100, dealerHitsSoft17: false, deck });
      bj.startHand(10);
      const lastState = Object.fromEntries(bj.stateParts().map((part) => part.split('=')));
      bj.double();
      const lastSettle = Object.fromEntries(bj.settleParts()!.map((part) => part.split('=')));
      const session = baseSession('blackjack', { bank: PEER, lastState, lastSettle });
      setSession(world, session);
      expect(view(world)).toMatchObject({
        phase: 'settled', bet: 20, dealerVisibleTotal: 17,
        hands: [{ cards: ['♦6', '♥5', '♥K'], total: 21, bet: 20, active: false }],
        lastResult: { bet: 20, delta: 20 },
      });
      const { cards: _cards, bet: _bet, ...legacySettle } = lastSettle;
      setSession(world, { ...session, lastSettle: legacySettle });
      expect(view(world)).toMatchObject({ phase: 'settled', bet: 10, hands: [{ cards: ['♦6', '♥5'], total: 11, active: false }] });
    } finally { await world.stop(); }
  });

  it('结算价差口径:lastResult.delta 恒为闲家增减,由面板按 dealer 字段换算本机视角', async () => {
    const world = await makeWorld(scratchDir);
    const bj = new RemoteBlackjack({ bankChips: 500, playerChips: 500, minBet: 10, maxBet: 100, dealerHitsSoft17: false, deck: bjDeck });
    bj.startHand(10);
    bj.stand(); // 闲家 20 停牌,庄家 17 不补 → 闲家赢
    const at = new Date().toISOString();
    setSession(world, baseSession('blackjack', { bank: ME, engine: bj, handsTotal: 3, settledHand: { round: 3, at } }));

    const snap = view(world);
    expect(snap).toMatchObject({ phase: 'settled', round: 3, lastResult: { round: 3, at } });
    expect(snap.lastResult.dealer).toBe('player'); // 本机坐庄
    expect(snap.lastResult.delta).toBe(10); // 闲家(对端)赢 10
    expect(snap.lastResult.dealerCards).toEqual(['♣7', '♠10']); // 结算后庄家牌全亮
    expect(snap.lastResult.hands[0].cards).toEqual(['♦10', '♥10']); // 横幅"闲家牌 vs 庄家牌"两段都要有牌(修前闲家段是空)
    await world.stop();
  });
});

it('联机花札客座按庄家提供的七文翻倍开关代打', async () => {
  const world = await makeWorld(scratchDir);
  try {
    const w = world as unknown as { hanafudaAutoAction: (kv: Record<string, string>) => string[] };
    const kv = { stage: 'decide', yourHand: '♣8', myScore: '7', oppScore: '5' };
    expect(w.hanafudaAutoAction({ ...kv, sevenDouble: 'true' })).toEqual(['yame']);
    expect(w.hanafudaAutoAction({ ...kv, sevenDouble: 'false' })).toEqual(['koikoi']);
    expect(w.hanafudaAutoAction({ ...kv, sevenDouble: 'false', yourHand: 'none' })).toEqual(['yame']);
  } finally { await world.stop(); }
});

describe('联机德州:按身份看牌', () => {
  it('本机是闲家:自己的底牌显示在"我"席,对端只见张数', async () => {
    const world = await makeWorld(scratchDir);
    setSession(world, baseSession('holdem', {
      bank: PEER,
      chips: { [ME]: 480, [PEER]: 460 },
      lastState: {
        turn: 'you', street: 'flop', pot: '60', toCall: '20', minRaise: '10',
        myChips: '480', oppChips: '460', myCommitted: '20', oppCommitted: '40',
        myFolded: 'false', oppFolded: 'false', myAllIn: 'false', oppAllIn: 'false',
        hole: 'A♠,K♥', board: '2♣,7♦,9♠', button: 'player',
      },
    }));

    const snap = view(world);
    expect(snap.playerCards).toEqual(['A♠', 'K♥']); // 自己的底牌
    expect(snap.aiCards).toBeNull(); // 对端底牌不可见
    expect(snap.aiHoleCount).toBe(2); // 只给张数
    expect(snap.playerCommitted).toBe(20);
    expect(snap.aiCommitted).toBe(40);
    expect(snap.player.chips).toBe(480); // 下席「我」= 本机筹码
    expect(snap.ai.chips).toBe(460);
    expect(snap.button).toBe('player'); // 本机庄位
    expect(snap.toAct).toBe('player');
    expect(snap.winner).toBeNull();
    expect(snap.currentBet).toBe(20); // 要跟金额取自 toCall
    await world.stop();
  });

  it('本机坐庄:自己的底牌可见,对端摊牌前不亮;行动权按本机侧映射', async () => {
    const world = await makeWorld(scratchDir);
    const hd = new RemoteHoldem({ bigBlind: 10, bankChips: 500, playerChips: 500 });
    hd.startHand();
    setSession(world, baseSession('holdem', { bank: ME, engine: hd }));

    const snap = view(world);
    const st = (hd as unknown as { state: { turn: string } }).state;
    expect(snap.playerCards.length).toBe(2); // 自己的底牌
    expect(snap.aiCards).toBeNull(); // 对端底牌不泄露
    expect(snap.aiHoleCount).toBe(2);
    expect(snap.toAct).toBe(st.turn === 'bank' ? 'player' : 'ai'); // 本机=bank
    expect(snap.button).toBe((hd as unknown as { state: { button: string } }).state.button === 'bank' ? 'player' : 'ai');
    expect(snap.player.chips).toBe(500);
    await world.stop();
  });

  it('本机是闲家:本街已投 + 欠注还原成"本街注额",最小加注目标不再偏低', async () => {
    const world = await makeWorld(scratchDir);
    setSession(world, baseSession('holdem', {
      bank: PEER,
      lastState: {
        turn: 'you', street: 'turn', pot: '300', toCall: '20', minRaise: '40',
        myChips: '700', oppChips: '700', myCommitted: '120', oppCommitted: '140',
        myStreet: '100', oppStreet: '120',
        hole: 'A♠,K♥', board: '2♣,7♦,9♠,J♥', button: 'player',
      },
    }));
    const snap = view(world);
    // 本街注额 = 已投 100 + 欠 20 = 120;面板 toCall = 120 - 100 = 20,最小加注到 = 120 + 40 = 160。
    expect(snap.currentBet).toBe(120);
    expect(snap.playerStreet).toBe(100);
    expect(snap.aiStreet).toBe(120);
    expect(snap.currentBet - snap.playerStreet).toBe(20); // 要跟 20
    expect(snap.currentBet + snap.minRaise).toBe(160); // 最小加注到 160(修前按 20 起算只得 60)
    await world.stop();
  });

  it('本机是闲家:结算到达后庄家底牌亮出,此前只有张数', async () => {
    const world = await makeWorld(scratchDir);
    const base = baseSession('holdem', {
      bank: PEER,
      lastState: {
        turn: 'bank', street: 'river', pot: '400', toCall: '0', minRaise: '40',
        myChips: '600', oppChips: '600', myCommitted: '200', oppCommitted: '200',
        myStreet: '0', oppStreet: '0', hole: 'A♠,K♥', board: '2♣,7♦,9♠,J♥,3♣', button: 'player',
      },
    });
    setSession(world, base);
    expect(view(world).aiCards).toBeNull(); // 摊牌前只见张数
    setSession(world, { ...base, lastSettle: { result: 'bank', dealer: 'Q♦,Q♠', board: '2♣,7♦,9♠,J♥,3♣' } });
    const snap = view(world);
    expect(snap.revealHole).toBe(true);
    expect(snap.aiCards).toEqual(['Q♦', 'Q♠']); // 结算后庄家底牌公开
    expect(snap).toMatchObject({ winner: 'ai', toAct: null, phase: 'idle' });
    await world.stop();
  });

  it('德州弃牌不亮对手底牌，兼容仍发送 dealer 的旧对端，重发牌也不沿用结算', async () => {
    const world = await makeWorld(scratchDir);
    try {
      const hd = new RemoteHoldem({ bigBlind: 10, bankChips: 500, playerChips: 500 });
      hd.startHand();
      hd.bankAct('fold');
      setSession(world, baseSession('holdem', { bank: ME, engine: hd }));
      expect(view(world)).toMatchObject({ byFold: true, revealHole: false, aiCards: null });
      expect(hd.settleParts()).toContain('dealer=none');
      hd.startHand();
      expect(hd.settleParts()).toBeNull();
      expect(view(world)).toMatchObject({ winner: null, revealHole: false, aiCards: null });
      setSession(world, baseSession('holdem', {
        bank: PEER, lastState: { turn: 'you', street: 'preflop', hole: '♠A,♥K' },
        lastSettle: { result: 'player', dealer: '♦Q,♠Q', reason: encodeURIComponent('庄家弃牌') },
      }));
      expect(view(world)).toMatchObject({ byFold: true, revealHole: false, aiCards: null, winner: 'player', toAct: null });
    } finally { await world.stop(); }
  });

  it('德州盲注全押直接结算时，客座也能看到自己的底牌和完整公共牌', async () => {
    const world = await makeWorld(scratchDir);
    try {
      const hd = new RemoteHoldem({ bigBlind: 10, bankChips: 5, playerChips: 5 });
      hd.startHand();
      expect(hd.state).toMatchObject({ done: true, street: 'showdown' });
      const lastSettle = Object.fromEntries(hd.settleParts()!.map((part) => part.split('=')));
      setSession(world, baseSession('holdem', { bank: PEER, lastSettle }));
      expect(view(world)).toMatchObject({
        playerCards: hd.state!.hole.player.map(formatCard), aiCards: hd.state!.hole.bank.map(formatCard),
        community: hd.state!.community.map(formatCard), revealHole: true, toAct: null,
      });
    } finally { await world.stop(); }
  });

  it('德州换庄后清除上一手的庄家视角和结算，等待新庄家发牌', async () => {
    const world = await makeWorld(scratchDir);
    try {
      const hd = new RemoteHoldem({ bigBlind: 10, bankChips: 500, playerChips: 500 });
      hd.startHand();
      hd.bankAct('fold');
      const session = baseSession('holdem', {
        engine: hd, handsTotal: 1, lastStateFp: 'previous-hand',
        lastState: Object.fromEntries(hd.bankStateParts().map((part) => part.split('='))),
        lastSettle: Object.fromEntries(hd.settleParts()!.map((part) => part.split('='))),
      });
      setSession(world, session);
      expect(view(world).playerCards).toHaveLength(2);
      await (world as unknown as { bankHandoff(): Promise<void> }).bankHandoff();
      expect(session).toMatchObject({ bank: PEER, engine: null, lastState: null, lastSettle: null, lastStateFp: undefined });
      expect(view(world)).toMatchObject({ round: 2, playerCards: [], aiCards: null, toAct: null, winner: null });
    } finally { await world.stop(); }
  });

  it('庄家端(本机)的回合提示取本机视角:底牌是自己的,筹码与需跟按庄家侧算', async () => {
    const world = await makeWorld(scratchDir);
    const hd = new RemoteHoldem({ bigBlind: 10, bankChips: 500, playerChips: 300, rng: () => 0 });
    hd.startHand();
    const session = baseSession('holdem', { bank: ME, engine: hd, chips: { [ME]: 500, [PEER]: 300 } });
    setSession(world, session);
    await (world as unknown as { afterHoldemAction: (s: unknown, e: unknown, at: string) => Promise<void> })
      .afterHoldemAction(session, hd, new Date().toISOString());

    const st = (hd as unknown as { state: { hole: { bank: unknown[]; player: unknown[] }; seats: { bank: { chips: number }; player: { chips: number } } } }).state;
    const myHole = st.hole.bank.map((c) => formatCard(c as never)).join(',');
    const peerHole = st.hole.player.map((c) => formatCard(c as never)).join(',');
    expect(myHole).not.toBe(peerHole); // 两边底牌不同,才能区分视角

    const saved = session.lastState as Record<string, string>;
    expect(saved.hole).toBe(myHole); // 修前这里是对方底牌(泄露)
    // 发客座的 state 仍是闲家视角,与庄家自己的提示不是同一份。
    const guest = (world as unknown as { kvFromParts: (p: string[]) => Record<string, string> }).kvFromParts(hd.stateParts());
    expect(guest.hole).toBe(peerHole);
    expect(saved.hole).not.toBe(guest.hole);

    expect(saved.myChips).toBe(String(st.seats.bank.chips));
    expect(saved.oppChips).toBe(String(st.seats.player.chips));
    await world.stop();
  });
});
