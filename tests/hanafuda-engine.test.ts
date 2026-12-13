/** 花札单机引擎测试:开局发牌、回合流转、场牌选择、こいこい/收手、流局、整场与挂起续局。
 *  直接操纵 world.state 摆已知残局(参照 552 行 dealerActing 测试的注入先例)。 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ToolCallContext } from 'cortico/core/types.ts';
import { dryMountWorld, fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import { CASINO } from '../src/definition.ts';
import { CasinoWorld } from '../src/world.ts';
import { CASINO_DEFAULTS } from '../src/config.ts';
import { formatCard } from '../src/cards.ts';
import { modelText } from '../src/model-text.ts';
import { newSeat, type HanafudaState, type TableState } from '../src/table.ts';
import { HANAFUDA_LIGHT, HANAFUDA_TANE, HANAFUDA_KASU, HANAFUDA_TAN, hanafudaAiPlay, hanafudaAiPick, hanafudaAiKoikoi, type HanaCard } from '../src/hanafuda.ts';
import { FakeHost } from './helpers/fake-host.ts';

const CALL = {} as ToolCallContext;
const zeroRng = () => 0;

let scratchDir: string;
beforeEach(() => { scratchDir = mkdtempSync(join(tmpdir(), 'hanafuda-engine-')); });
afterEach(() => rmSync(scratchDir, { recursive: true, force: true }));

function worldWith(rng?: () => number, cfgPatch: Partial<typeof CASINO_DEFAULTS> = {}): CasinoWorld {
  const ctx = fakeWorldContext(CASINO, { scratchDir });
  Object.assign(ctx.cfg, { dealDelayMs: 0, ...cfgPatch });
  return new CasinoWorld({ cfg: ctx.cfg, timezone: 'Asia/Shanghai', dataDir: ctx.dataDir, botDir: ctx.botDir, rng, firstMoverRng: () => 0.9 });
}

/** c(1,'L') = 1♠ 光牌;kind: L 光 / T 种 / N 短册 / K 粕;id 自动按同类同月递增。 */
function c(rank: number, kind: 'L' | 'T' | 'N' | 'K', id = 0): HanaCard {
  const suit = kind === 'L' ? HANAFUDA_LIGHT : kind === 'T' ? HANAFUDA_TANE : kind === 'N' ? HANAFUDA_TAN : HANAFUDA_KASU;
  return { rank, suit, id };
}

function hanafudaOf(world: CasinoWorld): HanafudaState {
  return (world as unknown as { state: TableState }).state.hanafuda!;
}

async function setupWorld(rng?: () => number, cfgPatch: Partial<typeof CASINO_DEFAULTS> = {}): Promise<{ world: CasinoWorld; host: FakeHost }> {
  const world = worldWith(rng, cfgPatch);
  const host = new FakeHost();
  await world.start(host);
  await world.webUi().invoke!('table', 'action', [{ action: 'newgame', game: 'hanafuda' }]);
  return { world, host };
}

/** AI 工具动作(hanafuda_act):AI 回合必须走工具,与面板玩家动作分开。 */
async function aiAct(world: CasinoWorld, args: Record<string, unknown>): Promise<string> {
  const def = world.tools().find((t) => t.name === 'hanafuda_act')!;
  return String(await def.handler(args, CALL));
}

async function snapOf(world: CasinoWorld): Promise<Record<string, unknown>> {
  return (await world.webUi().invoke!('table', 'state', [])) as Record<string, unknown>;
}

describe('花札:开局发牌', () => {
  it('newgame 后 8 手 / 8 场 / 24 山,首局玩家先手', async () => {
    const { world } = await setupWorld(zeroRng);
    const snap = await snapOf(world);
    expect(snap.game).toBe('hanafuda');
    expect((snap.handCards as unknown[]).length).toBe(8);
    expect(snap.aiHandCount).toBe(8);
    expect((snap.fieldCards as unknown[]).length).toBe(8);
    expect(snap.deckCount).toBe(24);
    expect(snap.turnOwner).toBe('player');
    expect(snap.phase).toBe('playHand');
    await world.stop();
  });

  it('第 2 局 AI 先手(每局轮换)', async () => {
    const { world } = await setupWorld(zeroRng);
    const h = hanafudaOf(world);
    // 双方各 1 张、无山札无场:玩家打完换手,AI 经工具打完 → 双方空 → 流局 → 第 2 局发牌
    h.playerHand = [c(1, 'K')];
    h.aiHand = [c(2, 'K')];
    h.field = [];
    h.deck = [];
    await world.webUi().invoke!('table', 'action', [{ action: 'hanafudaPlay', index: 0 }]);
    await aiAct(world, { action: 'play', index: 0 });
    const snap = await snapOf(world);
    expect(h.round).toBe(2);
    expect(snap.turnOwner).toBe('ai'); // 第 2 局 AI 先手
    await world.stop();
  });
});

describe('花札:本地回归', () => {
  it('AI 状态列出公开场牌，玩家暗手与山札只给张数', async () => {
    const { world } = await setupWorld(zeroRng);
    try {
      const h = hanafudaOf(world);
      h.aiHand = [];
      h.field = [c(1, 'L'), c(9, 'T'), c(12, 'K', 0), c(12, 'K', 1)];
      h.playerHand = [c(5, 'N')];
      h.deck = [c(7, 'T')];
      const tool = world.tools().find((t) => t.name === 'casino_table')!;
      const status = String(await tool.handler({ action: 'status' }, CALL));
      const field = h.field.map(formatCard).join(' ');
      expect(status).toContain(`场牌 4 张:${field};山札 1 张`);
      expect(status).toContain('你的手(0 张)');
      expect(status).not.toContain(formatCard(h.playerHand[0]!));
      expect(status).not.toContain(formatCard(h.deck[0]!));
      expect(modelText('en', 'Pal').hanafudaStatusHands([], 1, h.field.map(formatCard), 1))
        .toContain(`Pal holds 1 face-down; field (4): ${field}; deck 1`);
    } finally {
      await world.stop();
    }
  });

  it('从真实发牌一直继续:每出一张只翻一张山札,山札绝不被补成手牌', async () => {
    let seed = 1;
    const rng = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const { world } = await setupWorld(rng, { hanafudaRounds: 1 });
    try {
      const h = hanafudaOf(world);
      const invoke = world.webUi().invoke!;
      let plays = 0;
      while (!h.matchOver && plays < 30) {
        const side = h.pickOwner ?? h.turnOwner;
        const action = h.pickOwner ? 'pick' : h.phase === 'decide' ? 'koikoi' : 'play';
        if (action === 'play') {
          expect(side === 'ai' ? h.aiHand.length : h.playerHand.length).toBeGreaterThan(0);
          plays++;
        }
        if (side === 'ai') await aiAct(world, { action, index: 0 });
        else {
          const actions = { pick: 'hanafudaPick', koikoi: 'hanafudaKoikoi', play: 'hanafudaPlay' };
          await invoke('table', 'action', [{ action: actions[action], index: 0 }]);
        }
      }
      // 双方各 8 张:最多 16 次出牌就必然收场;若末手成役又喊こいこい,手牌已尽 → 按收手结算(第 15 手就结束)。
      expect(plays).toBeGreaterThanOrEqual(15);
      expect(plays).toBeLessThanOrEqual(16);
      // 关键回归:山札只被翻、从不回流手牌 —— 翻出的张数恒等于出牌次数。
      expect(h.deck).toHaveLength(24 - plays);
      expect(h.matchOver).toBe(true);
    } finally {
      await world.stop();
    }
  });
});

describe('花札:回合与配对', () => {
  it.each(['player', 'ai'] as const)('8 月二选一不能误收同号的 10 月鹿（%s）', async (side) => {
    const { world } = await setupWorld(zeroRng);
    try {
      const h = hanafudaOf(world);
      const deer = c(10, 'T');
      const goose = c(8, 'T');
      const chaff = c(8, 'K');
      const moon = c(8, 'L');
      h.turnOwner = side;
      h.field = [deer, c(4, 'K'), goose, chaff];
      h.playerHand = side === 'player' ? [moon] : [c(5, 'K')];
      h.aiHand = side === 'ai' ? [moon] : [c(5, 'K')];
      h.deck = [c(2, 'K')];
      const act = (action: string, args: Record<string, unknown>) => world.webUi().invoke!('table', 'action', [{ action, ...args }]);
      if (side === 'ai') {
        const receipt = await aiAct(world, { action: 'play', index: 0 });
        expect(receipt).toContain('index 0 = 芒上雁(8♥)；index 1 = 芒粕(8♣)');
        await aiAct(world, { action: 'pick', index: 0 });
      } else {
        await act('hanafudaPlay', { index: 0 });
        expect(await snapOf(world)).toMatchObject({ hanafudaPickKeys: ['8:1:0', '8:2:0'] });
        await expect(act('hanafudaPick', { index: 0, cardKey: '10:1:0' })).rejects.toThrow();
        expect(h.field).toContain(deer);
        await act('hanafudaPick', { index: 0, cardKey: '8:1:0' });
      }
      const collected = side === 'ai' ? h.aiCollect : h.playerCollect;
      expect(collected.tane).toEqual([goose]);
      expect(collected.light).toEqual([moon]);
      expect(h.field).toContain(deer);
      expect(h.field).toContain(chaff);
      expect(h.field).not.toContain(goose);
    } finally { await world.stop(); }
  });

  it('山札翻出后用于二选一：先显示翻牌，再收正确候选并保留翻牌提示', async () => {
    const { world } = await setupWorld(zeroRng);
    try {
      const h = hanafudaOf(world);
      const deer = c(10, 'T');
      const goose = c(8, 'T');
      const chaff = c(8, 'K');
      const moon = c(8, 'L');
      h.field = [deer, goose, chaff];
      h.playerHand = [c(1, 'K')];
      h.aiHand = [c(5, 'K')];
      h.deck = [c(2, 'K'), moon];
      const act = (action: string, args: Record<string, unknown>) => world.webUi().invoke!('table', 'action', [{ action, ...args }]);
      const reveal = { card: { r: 8, s: 0, id: 0 }, round: 1, side: 'player' };
      expect(await act('hanafudaPlay', { index: 0 })).toMatchObject({ hanafudaLastReveal: reveal, hanafudaPickKeys: ['8:1:0', '8:2:0'] });
      expect(await act('hanafudaPick', { index: 1, cardKey: '8:2:0' })).toMatchObject({ hanafudaLastReveal: reveal, hanafudaPickKeys: [] });
      expect(h.playerCollect).toMatchObject({ light: [moon], kasu: [chaff] });
      expect(h.field).toContain(deer);
      expect(h.field).toContain(goose);
      expect(h.deck).toEqual([c(2, 'K')]);
      const status = await world.tools().find((t) => t.name === 'casino_table')!.handler({ action: 'status' }, CALL);
      expect(status).toContain('山札翻出：芒上月(8♠)');
      expect(status).toMatch(/的收集：光 芒上月\(8♠\).*粕 芒粕\(8♣\)/);
      expect(status).not.toContain('2♣');
    } finally { await world.stop(); }
  });
  it('打出配场牌即收走;翻山札无配对留场;回合换对方', async () => {
    const { world } = await setupWorld(zeroRng);
    const h = hanafudaOf(world);
    h.playerHand = [c(1, 'N'), c(2, 'K')];
    h.field = [c(1, 'K')];
    h.deck = [c(3, 'K')];
    h.aiHand = [c(2, 'K', 1)];
    const snap = (await world.webUi().invoke!('table', 'action', [{ action: 'hanafudaPlay', index: 0 }])) as Record<string, unknown>;
    // 打 1♦(松短册)收场 1♣;翻 3♣ 留场 → 换 AI
    expect(snap.turnOwner).toBe('ai');
    expect((snap.playerCollect as { tan: unknown[] }).tan.length).toBe(1);
    expect((snap.playerCollect as { kasu: unknown[] }).kasu.length).toBe(1);
    expect((snap.fieldCards as Array<{ r: number }>).map((x) => x.r)).toEqual([3]);
    await world.stop();
  });

  it('场同月 2 张触发 pick:选收哪张,另一张留场,选完继续翻山札', async () => {
    const { world } = await setupWorld(zeroRng);
    const h = hanafudaOf(world);
    h.playerHand = [c(1, 'L')];
    h.field = [c(1, 'K', 0), c(1, 'K', 1)];
    h.deck = [c(5, 'K')];
    h.aiHand = [c(2, 'K')];
    let snap = (await world.webUi().invoke!('table', 'action', [{ action: 'hanafudaPlay', index: 0 }])) as Record<string, unknown>;
    expect(snap.pickOwner).toBe('player');
    expect(h.pendingCard).toEqual(c(1, 'L'));
    // pick 前打牌会被拒
    await expect(world.webUi().invoke!('table', 'action', [{ action: 'hanafudaPlay', index: 0 }])).rejects.toThrow();
    snap = (await world.webUi().invoke!('table', 'action', [{ action: 'hanafudaPick', index: 0 }])) as Record<string, unknown>;
    // 收 A♣#0 + A♠;留 A♣#1;翻 5♣ 留场 → 换 AI
    expect(snap.pickOwner).toBeNull();
    expect((snap.playerCollect as { light: unknown[] }).light.length).toBe(1);
    expect((snap.fieldCards as Array<{ r: number; s: number }>).map((x) => `${x.r}/${x.s}`)).toEqual(['1/2', '5/2']);
    expect(snap.turnOwner).toBe('ai');
    await world.stop();
  });

  it('场同月已成摞(3 张):一张同月牌一次收走整摞,不把牌塞进场凑成 4 张', async () => {
    const { world } = await setupWorld(zeroRng);
    try {
      const h = hanafudaOf(world);
      // 开局可能发出同月 3 张(规则文档 2.1:成摞,之后一张同月牌整摞收走)
      h.field = [c(12, 'K', 0), c(12, 'K', 1), c(12, 'K', 2), c(4, 'K')];
      h.playerHand = [c(12, 'L')];
      h.deck = [c(7, 'K')];
      h.aiHand = [c(5, 'K')];
      const snap = (await world.webUi().invoke!('table', 'action', [{ action: 'hanafudaPlay', index: 0 }])) as Record<string, unknown>;
      expect(h.field.every((f) => f.rank !== 12)).toBe(true); // 修复前:打出的桐凰被塞进场 → 4 张同月
      expect((snap.fieldCards as Array<{ r: number }>).map((x) => x.r)).toEqual([4, 7]);
      expect((snap.playerCollect as { kasu: unknown[] }).kasu.length).toBe(3);
      expect((snap.playerCollect as { light: unknown[] }).light.length).toBe(1);
    } finally { await world.stop(); }
  });

  it('index 越界被拒绝', async () => {    const { world } = await setupWorld(zeroRng);
    await expect(world.webUi().invoke!('table', 'action', [{ action: 'hanafudaPlay', index: 99 }])).rejects.toThrow();
    await expect(world.webUi().invoke!('table', 'action', [{ action: 'hanafudaPlay', index: -1 }])).rejects.toThrow();
    await world.stop();
  });
});

describe('花札:役决策与结算', () => {
  /** 把玩家收集区摆成"差一张 3♦ 即赤短"的残局,手牌 3♦、场牌 3♣(打出即配对收走凑齐)。
   *  手牌留一张备用:末手牌打光时手牌已尽,こいこい会被引擎改判为收手(另一个测试专测这种局面)。 */
  async function setupAkatanPending(): Promise<{ world: CasinoWorld; host: FakeHost }> {
    const { world, host } = await setupWorld(zeroRng);
    const h = hanafudaOf(world);
    h.playerCollect.tan = [c(1, 'N'), c(2, 'N')];
    h.playerHand = [c(3, 'N'), c(6, 'K')];
    h.field = [c(3, 'K')];
    h.deck = [c(4, 'K')];
    h.aiHand = [c(5, 'K')];
    return { world, host };
  }

  it('打出促成赤短 → decide;stop 划筹码 + 记累计文 + 进第 2 局', async () => {
    const { world } = await setupAkatanPending();
    let snap = (await world.webUi().invoke!('table', 'action', [{ action: 'hanafudaPlay', index: 0 }])) as Record<string, unknown>;
    expect(snap.phase).toBe('decide');
    expect(snap.newYaku).toEqual(['赤短 5文']);
    snap = (await world.webUi().invoke!('table', 'action', [{ action: 'hanafudaStop' }])) as Record<string, unknown>;
    // 赤短 5 分(短册 3 张,无加笔);对方没喊 koikoi,不满 7 文 → 5 文划转
    expect((snap.player as { chips: number }).chips).toBe(1005);
    expect((snap.ai as { chips: number }).chips).toBe(995);
    expect((snap.matchScores as { player: number }).player).toBe(5);
    expect(snap.round).toBe(2);
    expect(snap.matchOver).toBe(false);
    await world.stop();
  });

  it('手牌已尽时こいこい被改判为收手:成役的分照常入账,不再白流局', async () => {
    const { world } = await setupWorld(zeroRng, { hanafudaRounds: 1 });
    try {
      const h = hanafudaOf(world);
      h.playerCollect.tan = [c(1, 'N'), c(2, 'N')];
      h.playerHand = [c(3, 'N')]; // 最后一张
      h.field = [c(3, 'K')];
      h.deck = [c(4, 'K')];
      h.aiHand = [c(5, 'K')];
      await world.webUi().invoke!('table', 'action', [{ action: 'hanafudaPlay', index: 0 }]);
      expect(h.phase).toBe('decide');
      const snap = (await world.webUi().invoke!('table', 'action', [{ action: 'hanafudaKoikoi' }])) as Record<string, unknown>;
      // 修复前:こいこい → 换手 → 对手打完最后一张 → 双方手牌空 → 流局,赤短 5 文白丢
      expect(h.playerKoikoi).toBe(false);
      expect(h.winner).toBe('player');
      expect((snap.player as { chips: number }).chips).toBe(1005);
      expect((snap.matchScores as { player: number }).player).toBe(5);
      expect(snap.matchOver).toBe(true);
    } finally { await world.stop(); }
  });

  it('koikoi 继续:记标记换手;对方收手时分数翻倍', async () => {
    const { world } = await setupAkatanPending();
    await world.webUi().invoke!('table', 'action', [{ action: 'hanafudaPlay', index: 0 }]);
    let snap = (await world.webUi().invoke!('table', 'action', [{ action: 'hanafudaKoikoi' }])) as Record<string, unknown>;
    expect((snap.playerKoikoi as boolean)).toBe(true);
    expect(snap.turnOwner).toBe('ai');
    // AI 收集区摆成差一张 8♠ 即三光的残局,场牌 8♣ 让打出配对收走;AI stop → 6 分,玩家喊过 koikoi → ×2
    const h = hanafudaOf(world);
    h.aiCollect.light = [c(1, 'L'), c(3, 'L')];
    h.aiHand = [c(8, 'L')];
    h.field = [c(8, 'K')];
    snap = (await aiAct(world, { action: 'play', index: 0 }).then(() => snapOf(world))) as Record<string, unknown>;
    expect(snap.phase).toBe('decide');
    snap = (await aiAct(world, { action: 'stop' }).then(() => snapOf(world))) as Record<string, unknown>;
    expect((snap.ai as { chips: number }).chips).toBe(1000 + 12);
    expect((snap.player as { chips: number }).chips).toBe(1000 - 12);
    await world.stop();
  });

  it('七文翻倍:四光 8 分收手 → ≥7 ×2 = 16 划转', async () => {
    const { world } = await setupWorld(zeroRng, { hanafudaSevenDouble: true });
    const h = hanafudaOf(world);
    // 摆三光残局,场牌 Q♣ 让玩家打出 Q♠(桐凰)配对收走 → 四光 8 分 ≥7 → ×2 = 16
    h.playerCollect.light = [c(1, 'L'), c(3, 'L'), c(8, 'L')];
    h.playerHand = [c(12, 'L')];
    h.field = [c(12, 'K')];
    h.deck = [c(4, 'K')];
    h.aiHand = [c(5, 'K')];
    const snap = (await world.webUi().invoke!('table', 'action', [{ action: 'hanafudaPlay', index: 0 }])) as Record<string, unknown>;
    expect(snap.phase).toBe('decide');
    const stopped = (await world.webUi().invoke!('table', 'action', [{ action: 'hanafudaStop' }])) as Record<string, unknown>;
    expect((stopped.player as { chips: number }).chips).toBe(1016);
    await world.stop();
  });

  it('流局:双方手牌与山札打空无人成役 → 0 文进下一局', async () => {
    const { world } = await setupWorld(zeroRng);
    const h = hanafudaOf(world);
    h.playerHand = [c(1, 'K')];
    h.aiHand = [c(2, 'K')];
    h.field = [];
    h.deck = [];
    await world.webUi().invoke!('table', 'action', [{ action: 'hanafudaPlay', index: 0 }]);
    await aiAct(world, { action: 'play', index: 0 });
    // 玩家打完(山札空)→ 换手 AI → AI 打完 → 双方空 → 流局 → 第 2 局
    expect(h.round).toBe(2);
    expect(h.matchScores.ai).toBe(0);
    expect(h.matchScores.player).toBe(0);
    expect(h.winner).toBeNull(); // 新一局已发牌,无胜者
    await world.stop();
  });
});

describe('花札:整场与挂起', () => {
  it('单局制(hanafudaRounds=1)收手后整场结束,againHanafuda 重开重置筹码', async () => {
    const { world } = await setupWorld(zeroRng, { hanafudaRounds: 1 });
    const h = hanafudaOf(world);
    h.playerCollect.tan = [c(1, 'N'), c(2, 'N')];
    h.playerHand = [c(3, 'N')];
    h.field = [c(3, 'K')];
    h.deck = [c(4, 'K')];
    h.aiHand = [c(5, 'K')];
    await world.webUi().invoke!('table', 'action', [{ action: 'hanafudaPlay', index: 0 }]);
    const snap = (await world.webUi().invoke!('table', 'action', [{ action: 'hanafudaStop' }])) as Record<string, unknown>;
    expect(snap.matchOver).toBe(true);
    expect(snap.finalWinner).toBe('player');
    // 筹码改变后再来一场:重置回 1000
    const again = (await world.webUi().invoke!('table', 'action', [{ action: 'againHanafuda' }])) as Record<string, unknown>;
    expect(again.matchOver).toBe(false);
    expect((again.player as { chips: number }).chips).toBe(1000);
    expect(again.round).toBe(1);
    await world.stop();
  });

  it('挂起与续局:leave 后进挂起列表,resume 恢复原局面', async () => {
    const { world } = await setupWorld(zeroRng);
    const h = hanafudaOf(world);
    h.playerHand = [c(1, 'L')];
    h.field = [c(1, 'K', 0), c(1, 'K', 1)];
    h.deck = [c(5, 'K')];
    h.aiHand = [c(2, 'K')];
    await world.webUi().invoke!('table', 'action', [{ action: 'hanafudaPlay', index: 0 }]);
    await world.webUi().invoke!('table', 'action', [{ action: 'hanafudaPick', index: 0 }]);
    const snapLeave = (await world.webUi().invoke!('table', 'action', [{ action: 'leave' }])) as Record<string, unknown>;
    expect(snapLeave.game).toBeNull();
    // 挂起列表(casino_table 空桌分支)——直接验证状态
    const st = (world as unknown as { state: TableState }).state;
    expect(st.hanafuda).not.toBeNull();
    expect(st.game).toBeNull();
    const snapResume = (await world.webUi().invoke!('table', 'action', [{ action: 'resume', game: 'hanafuda' }])) as Record<string, unknown>;
    expect(snapResume.game).toBe('hanafuda');
    expect(snapResume.turnOwner).toBe('ai'); // 玩家打完并 pick 完,轮到 AI
    await world.stop();
  });

  it('新一局发牌即清掉上一局最后翻出的山札(不等第一次翻牌)', async () => {
    const { world } = await setupWorld(zeroRng);
    try {
      const h = hanafudaOf(world);
      h.playerHand = [c(1, 'K')];
      h.aiHand = [c(2, 'K')];
      h.field = [];
      h.deck = [c(3, 'K')];
      // 玩家打完翻出山札 → 留下 lastReveal；AI 打完 → 双方空手 → 流局 → 发第 2 局。
      const first = (await world.webUi().invoke!('table', 'action', [{ action: 'hanafudaPlay', index: 0 }])) as Record<string, unknown>;
      expect(first.hanafudaLastReveal).toMatchObject({ card: { r: 3, s: 2, id: 0 }, round: 1 });
      await aiAct(world, { action: 'play', index: 0 });
      const snap = await snapOf(world);
      expect(h.round).toBe(2);
      expect(snap.hanafudaLastReveal).toBeUndefined();
      expect(h.lastReveal).toBeUndefined();
    } finally { await world.stop(); }
  });

  it('放弃游戏:归档挂起的那一场并清掉存档槽,不再被迫重开', async () => {
    const { world } = await setupWorld(zeroRng);
    try {
      await world.webUi().invoke!('table', 'action', [{ action: 'leave' }]);
      const st = (world as unknown as { state: TableState }).state;
      expect(st.hanafuda).not.toBeNull();
      const snap = (await world.webUi().invoke!('table', 'action', [{ action: 'abandon', game: 'hanafuda' }])) as Record<string, unknown>;
      expect(snap.game).toBeNull();
      expect(st.hanafuda).toBeNull();
      expect((snap.pausedGames as string[]).includes('hanafuda')).toBe(false);
      // 归档后不能再放弃同一场。
      await expect(world.webUi().invoke!('table', 'action', [{ action: 'abandon', game: 'hanafuda' }])).rejects.toThrow();
    } finally { await world.stop(); }
  });
});

describe('花札 AI 决策纯函数', () => {
  it('hanafudaAiPlay:有配对优先选高价值;无配对先丢粕', () => {
    const hand = [c(1, 'K'), c(2, 'T'), c(3, 'L')];
    const field = [c(3, 'K'), c(2, 'K')];
    // 2♥ 配 2♣(种 3 分)vs 3♠ 配 3♣(光 4 分)→ 选 3♠(index 2)
    expect(hanafudaAiPlay(hand, field)).toBe(2);
    const noMatch = hanafudaAiPlay([c(1, 'T'), c(2, 'N'), c(3, 'K')], [c(9, 'K')]);
    expect(noMatch).toBe(2); // 无配对:先丢粕
  });

  it('hanafudaAiPlay:收益按"实际入袋的牌"算——宁可打粕抢场上的光', () => {
    // 打 1♣(粕)收场上 1♠(光)= 粕+光;打 2♦(短册)收 2♣(粕)= 短册+粕 → 抢光更值
    expect(hanafudaAiPlay([c(1, 'K'), c(2, 'N')], [c(1, 'L'), c(2, 'K')])).toBe(0);
  });

  it('AI 出牌估值：二选一只计入实际会收走的一张，三张成摞仍全计', () => {
    const hand = [c(8, 'K'), c(11, 'L')];
    const field = [c(8, 'L'), c(8, 'T'), c(11, 'T')];
    // 8 月二选一只值 5，低于 11 月的 7；成摞时才值 9。
    expect(hanafudaAiPlay(hand, field)).toBe(1);
    expect(hanafudaAiPlay(hand, [...field, c(8, 'K', 1)])).toBe(0);
  });

  it('hanafudaAiPick:两张同月收类别价值高的', () => {
    expect(hanafudaAiPick([c(1, 'K'), c(1, 'L')])).toBe(1);
    expect(hanafudaAiPick([c(1, 'L'), c(1, 'K')])).toBe(0);
  });

  it('hanafudaAiKoikoi:不落后且 ≥4 文继续;落后收手;7 文以上收手吃七文翻倍', () => {
    expect(hanafudaAiKoikoi(5, 3)).toBe(true);
    expect(hanafudaAiKoikoi(4, 4)).toBe(true);
    expect(hanafudaAiKoikoi(2, 6)).toBe(false);
    expect(hanafudaAiKoikoi(0, 0)).toBe(false);
    // 七文翻倍开着:7 文不落后就收手(14 文落袋),再搏 3 分只多 6 文
    expect(hanafudaAiKoikoi(7, 6, true)).toBe(false);
    // 关了七文翻倍:7 文照样按 4 文策略继续
    expect(hanafudaAiKoikoi(7, 6, false)).toBe(true);
  });
});
