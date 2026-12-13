/**
 * 联机观战视角回归:每个玩家只看到"自己庄/闲身份"能看到的牌面。
 * 席位约定统一为——'player' 位 = 本机(面板下方"我"席),'ai' 位 = 远程对手。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { RemoteBlackjack } from '../src/remote-blackjack.ts';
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
