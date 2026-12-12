/**
 * 联机观战视角回归:每个玩家只看到"自己庄/闲身份"能看到的牌面。
 * 席位约定统一为——'player' 位 = 本机(面板下方"我"席),'ai' 位 = 远程对手。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { RemoteBlackjack } from '../src/remote-blackjack.ts';
import { RemoteHoldem } from '../src/remote-holdem.ts';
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
    starpostPollMs: 0,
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
    expect(snap.aiRole).toBe('ai'); // 对方坐庄,面板上席标「对方」
    expect(snap.hands[0].cards).toEqual(['♥10', '♠10']); // 自己的暗牌自己是知道的
    expect(snap.dealerCards).toEqual(['♦10']); // 庄家只有明牌
    expect(snap.dealerTotal).toBeNull(); // 暗牌点数不泄
    expect(snap.holeCount).toBe(0);
    await world.stop();
  });

  it('结算价差口径:lastResult.delta 恒为闲家增减,由面板按 dealer 字段换算本机视角', async () => {
    const world = await makeWorld(scratchDir);
    const bj = new RemoteBlackjack({ bankChips: 500, playerChips: 500, minBet: 10, maxBet: 100, dealerHitsSoft17: false, deck: bjDeck });
    bj.startHand(10);
    bj.stand(); // 闲家 20 停牌,庄家 17 不补 → 闲家赢
    setSession(world, baseSession('blackjack', { bank: ME, engine: bj }));

    const snap = view(world);
    expect(snap.lastResult.dealer).toBe('player'); // 本机坐庄
    expect(snap.lastResult.delta).toBe(10); // 闲家(对端)赢 10
    expect(snap.lastResult.dealerCards).toEqual(['♣7', '♠10']); // 结算后庄家牌全亮
    await world.stop();
  });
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
    expect(snap.toAct).toBe('player'); // 轮到自己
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
});
