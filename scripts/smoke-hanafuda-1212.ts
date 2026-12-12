/** 一次性冒烟:2026-12-12 花札逻辑层修复的运行时路径逐条走一遍。
 *  与单测不同,这里只驱动真实公开入口,打印实际状态,人工核对行为。 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ToolCallContext } from 'cortico/core/types.ts';
import { fakeWorldContext } from 'cortico/extensions/dry-mount.ts';
import { CASINO } from '../src/definition.ts';
import { CasinoWorld } from '../src/world.ts';
import { CASINO_DEFAULTS } from '../src/config.ts';
import { hanafudaAiPlay, hanafudaAiPick, hanafudaAiKoikoi, HANAFUDA_LIGHT, HANAFUDA_TANE, HANAFUDA_KASU, HANAFUDA_TAN, type HanaCard } from '../src/hanafuda.ts';
import { RemoteHanafuda } from '../src/remote-hanafuda.ts';
import { buildPanelSnapshot } from '../src/panel-snapshot.ts';
import type { TableState } from '../src/table.ts';

const CALL = {} as ToolCallContext;
let pass = 0, fail = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${detail}`); }
}
function c(rank: number, kind: 'L' | 'T' | 'N' | 'K', id = 0): HanaCard {
  const suit = kind === 'L' ? HANAFUDA_LIGHT : kind === 'T' ? HANAFUDA_TANE : kind === 'N' ? HANAFUDA_TAN : HANAFUDA_KASU;
  return { rank, suit, id };
}

async function newLocalWorld(cfgPatch: Partial<typeof CASINO_DEFAULTS> = {}) {
  const scratchDir = mkdtempSync(join(tmpdir(), 'smoke-hf-'));
  const ctx = fakeWorldContext(CASINO, { scratchDir });
  Object.assign(ctx.cfg, { dealDelayMs: 0, ...cfgPatch });
  const world = new CasinoWorld({ cfg: ctx.cfg, timezone: 'Asia/Shanghai', dataDir: ctx.dataDir, botDir: ctx.botDir, rng: () => 0.5, firstMoverRng: () => 0.9 });
  const { FakeHost } = await import('../tests/helpers/fake-host.ts');
  const host = new FakeHost();
  await world.start(host);
  await world.webUi().invoke!('table', 'action', [{ action: 'newgame', game: 'hanafuda' }]);
  const h = () => (world as unknown as { state: TableState }).state.hanafuda!;
  const invoke = world.webUi().invoke!.bind(world.webUi());
  const aiAct = async (args: Record<string, unknown>) => String((world.tools().find((t) => t.name === 'hanafuda_act')!).handler(args, CALL));
  return { world, host, scratchDir, h, invoke, aiAct };
}

console.log('── 1. 本地:场同月 3 张,打出同月牌 → 整摞全收 ──');
{
  const { world, scratchDir, h, invoke } = await newLocalWorld();
  try {
    const st = h();
    st.phase = 'playHand'; st.turnOwner = 'player'; st.pickOwner = null;
    st.playerHand = [c(1, 'L', 10)];
    st.aiHand = [c(5, 'K')];
    st.field = [c(1, 'K', 11), c(1, 'T', 12), c(1, 'N', 13), c(2, 'K')];
    st.deck = [c(3, 'K')];
    await invoke('table', 'action', [{ action: 'hanafudaPlay', index: 0 }]);
    const s = h();
    check('打出的 1♠ + 场 3 张同月全部入袋', s.playerCollect.light.length === 1 && s.playerCollect.kasu.length === 1 && s.playerCollect.tane.length === 1 && s.playerCollect.tan.length === 1,
      JSON.stringify({ light: s.playerCollect.light.length, tane: s.playerCollect.tane.length, tan: s.playerCollect.tan.length, kasu: s.playerCollect.kasu.length }));
    check('场牌里没有残留同月', !s.field.some((f) => f.rank === 1), JSON.stringify(s.field));
    check('翻山札后场上是 2♣/3♣ 之后翻出的牌', s.field.length === 2, JSON.stringify(s.field));
  } finally { await world.stop(); rmSync(scratchDir, { recursive: true, force: true }); }
}

console.log('── 2. 本地:翻山札翻出同月 3 张(场上先有 2,山再翻 1 → 凑成 3) ──');
{
  const { world, scratchDir, h, invoke } = await newLocalWorld();
  try {
    const st = h();
    st.phase = 'playHand'; st.turnOwner = 'player'; st.pickOwner = null;
    st.playerHand = [c(4, 'K')]; // 无配对 → 留场
    st.aiHand = [c(5, 'K')];
    st.field = [c(1, 'K', 11), c(1, 'T', 12), c(1, 'N', 14), c(2, 'K')]; // 场已含同月 3 张(成摞)
    st.deck = [c(1, 'L', 15)]; // 翻出第 4 张 → matched=3 → 整摞全收
    await invoke('table', 'action', [{ action: 'hanafudaPlay', index: 0 }]);
    const s = h();
    const got = s.playerCollect.light.length + s.playerCollect.tane.length + s.playerCollect.tan.length + s.playerCollect.kasu.length;
    check('翻出牌配场同月 3 张 → 整摞一次收走(共 4 张)', got === 4, JSON.stringify(s.playerCollect));
    check('场牌里不再有 1 月', !s.field.some((f) => f.rank === 1), JSON.stringify(s.field.map((f) => f.rank)));
    check('山札已空、回合正常推进(不卡待选)', s.deck.length === 0 && s.pickOwner === null);
  } finally { await world.stop(); rmSync(scratchDir, { recursive: true, force: true }); }
}

console.log('── 3. 本地:手牌已尽点こいこい → 改判收手 ──');
{
  const { world, scratchDir, h, invoke } = await newLocalWorld();
  try {
    const st = h();
    // 摆一个玩家已成役(平 1 文)且手牌为 0 的 decide 局面
    st.phase = 'decide'; st.turnOwner = 'player';
    st.playerHand = [];
    st.aiHand = [c(7, 'K')];
    st.playerCollect.tan = [c(1, 'N'), c(2, 'N')]; // 短册差一张不成;用「平」:任意粕即可?直接给种 1 张 = 平
    st.playerCollect.tan = [];
    st.playerCollect.kasu = [];
    st.playerCollect.tane = [c(1, 'T')]; // 平(种 12 张之一)→ 1 文
    st.aiCollect = { light: [], tane: [], tan: [], kasu: [] };
    const s0 = h();
    const koikoiBefore = s0.playerKoikoi;
    void await invoke('table', 'action', [{ action: 'hanafudaKoikoi' }]);
    const s = h();
    check('こいこi 未被记为继续(改判收手)', koikoiBefore === false && s.playerKoikoi !== true, `before=${koikoiBefore} after=${s.playerKoikoi}`);
    check('本局按收手结算(不是流局)', s.history.length > 0 && s.history[s.history.length - 1]!.winner === 'player', JSON.stringify(s.history));
  } finally { await world.stop(); rmSync(scratchDir, { recursive: true, force: true }); }
}

console.log('── 4. 联机:成摞全收 + 空手こいこi 改判 + pick 不重排 ──');
{
  const rc: RemoteHanafuda[] = [];
  void rc;
  const e = new RemoteHanafuda({ bankChips: 100, playerChips: 100, rng: () => 0.5, deck: [
    // 切片:庄手 0-7 / 客手 8-15 / 场 16-23 / 山 24-47。山不含 1 月。
    c(9, 'K', 1), c(9, 'K', 2), c(9, 'K', 3), c(11, 'K', 5), c(11, 'K', 6), c(13, 'K', 7), c(2, 'K', 11), c(3, 'K', 12), // 庄手
    c(1, 'L', 0), c(4, 'K', 13), c(5, 'K', 14), c(6, 'K', 15), c(7, 'K', 16), c(8, 'K', 17), c(10, 'K', 18), c(12, 'K', 19), // 客手(首张 1♠)
    c(1, 'T', 21), c(1, 'N', 22), c(1, 'K', 20), c(2, 'T', 24), c(2, 'N', 25), c(3, 'T', 26), c(3, 'N', 27), c(4, 'T', 28), // 场(1 月 3 张)
    c(4, 'N', 29), c(5, 'T', 30), c(5, 'N', 31), c(6, 'T', 32), c(6, 'N', 33), c(7, 'T', 34), c(7, 'N', 35), c(8, 'T', 36),
    c(8, 'N', 37), c(10, 'T', 38), c(10, 'N', 39), c(11, 'T', 40), c(11, 'N', 41), c(12, 'T', 42), c(12, 'N', 43), c(2, 'L', 44),
    c(3, 'L', 45), c(4, 'L', 46), c(5, 'L', 47), c(6, 'L', 48), c(7, 'L', 49), c(8, 'L', 50), c(9, 'L', 51), c(10, 'L', 52), // 山(无 1 月)
  ] });
  e.startHand();
  const st = e.state!;
  const onesOnField = st.field.filter((f) => f.rank === 1).length;
  check('定制场牌含同月 3 张', onesOnField === 3, `field=${st.field.map((f) => f.rank).join(',')}`);
  // 客座(玩家)手牌首张是 1♠ → playerPlay 应整摞全收
  const handIdx = st.playerHand.findIndex((x) => x.rank === 1 && x.suit === HANAFUDA_LIGHT);
  check('客座手牌含 1♠', handIdx >= 0);
  e.playerPlay(handIdx);
  const s2 = e.state!;
  const collected = s2.playerCollect;
  const totalCollected = collected.light.length + collected.tane.length + collected.tan.length + collected.kasu.length;
  check('打出 1♠ 整摞全收:至少 4 张(1♠+场3张)', totalCollected >= 4, JSON.stringify(collected));
  check('场牌中不再有 1 月', !s2.field.some((f) => f.rank === 1));
  // pick 不重排:再摆一个二选一
  const e2 = new RemoteHanafuda({ bankChips: 100, playerChips: 100, rng: () => 0.5 });
  e2.startHand();
  const st2 = e2.state!;
  st2.field = [c(1, 'T', 0), c(5, 'K', 1), c(1, 'N', 2), c(6, 'K', 3)];
  st2.playerHand = [c(1, 'K', 4)];
  st2.pickOwner = null; st2.phase = 'play'; st2.turn = 'player';
  e2.playerPlay(0);
  check('凑 2 张同月进入二选一', st2.pickOwner === 'player' && st2.pickCards.length === 2);
  e2.playerPick(0); // 收走 pickCards[0]=1♥,留下的 1♦ 保持原位(原 index 2 → splice 后 index 1);随后自动翻山札会再进一张
  const ranks = st2.field.map((f) => f.rank);
  check('pick 后留下的牌保持原位(不被挪到队尾)', ranks[0] === 5 && ranks[1] === 1 && ranks[2] === 6, ranks.join(','));
}

console.log('── 5. 联机:空手こいこい → koikoiBlocked(按收手) ──');
{
  const e = new RemoteHanafuda({ bankChips: 100, playerChips: 100, rng: () => 0.5 });
  e.startHand();
  const st = e.state!;
  st.phase = 'decide'; st.turn = 'player';
  st.playerHand = [];
  st.bankHand = [c(7, 'K')];
  st.playerCollect = { light: [], tane: [c(1, 'T')], tan: [], kasu: [] }; // 平 1 文
  st.bankCollect = { light: [], tane: [], tan: [], kasu: [] };
  e.playerKoikoi();
  check('空手こいこい后本局直接结算', st.done === true);
  check('按收手判客座胜(不是流局)', st.winner === 'player', String(st.winner));
}

console.log('── 6. AI 策略函数 ──');
{
  // 抢光:场上有 1♠(光),手里有 1♣(粕) 和 4♦(短册,无配对)——应打 1♣ 抢光
  const idx = hanafudaAiPlay([c(4, 'N'), c(1, 'K')], [c(1, 'L'), c(7, 'K')]);
  check('AI 会先打粕抢场上的光', idx === 1, `idx=${idx}`);
  check('七文翻倍开启:7 文不落后即收手', hanafudaAiKoikoi(7, 5, true) === false);
  check('七文翻倍关闭:维持原策略继续搏', hanafudaAiKoikoi(7, 5, false) === true);
  check('pick 仍选类别价值高的', hanafudaAiPick([c(1, 'K'), c(1, 'L')]) === 1);
}

console.log('── 7. 快照口径:菊上杯兼粕 + 联机单局制 ──');
{
  const { world, scratchDir, h, invoke } = await newLocalWorld();
  try {
    const st = h();
    st.playerCollect.tane = [c(9, 'T')]; // 菊上杯
    const snap = (await invoke('table', 'state', [])) as Record<string, unknown>;
    const text = JSON.stringify(snap);
    check('快照里粕列含「菊上杯(兼粕)」', text.includes('菊上杯(兼粕)'), text.slice(0, 200));
  } finally { await world.stop(); rmSync(scratchDir, { recursive: true, force: true }); }
}

console.log('── 8. 整场结束清空成役横幅 ──');
{
  const { world, scratchDir, h, invoke } = await newLocalWorld({ hanafudaRounds: 1 });
  try {
    const st = h();
    st.phase = 'decide'; st.turnOwner = 'player';
    st.playerCollect.tane = [c(1, 'T')];
    st.newYaku = ['平'];
    st.playerHand = [c(4, 'K')];
    await invoke('table', 'action', [{ action: 'hanafudaStop' }]);
    const s = h();
    check('比赛结束(matchOver)', s.matchOver === true);
    check('newYaku 已清空', s.newYaku.length === 0, JSON.stringify(s.newYaku));
  } finally { await world.stop(); rmSync(scratchDir, { recursive: true, force: true }); }
}

console.log(`\n冒烟结果: ${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
