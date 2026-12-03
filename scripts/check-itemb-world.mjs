/** 端到端(事件驱动架构):AI 走 itemb.turn 事件 + casino_itemb 工具,玩家走面板 ib-* 动作。 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CasinoWorld } from '../src/world.ts';

const dir = mkdtempSync(join(tmpdir(), 'itemb-e2e-'));
const cfg = {
  startChips: 200, minBet: 10, maxBet: 200, holdemBlind: 10,
  dealerHitsSoft17: false, hanafudaRounds: 3, hanafudaSevenDouble: true,
  hanafudaNintendo: false, proactiveInvite: false,
  starpostEnabled: false, starpostBotId: '', starpostToken: '', starpostPollMs: 20000,
};
/** 收集推给 AI 的事件(模拟模型看到的世界)。 */
const events = [];
const host = { pushEvent: (e) => { events.push(e); }, getBotId: () => 'test' };
const world = new CasinoWorld({ cfg, timezone: 'Asia/Shanghai', dataDir: dir, botDir: dir, rng: () => 0.5 });
await world.start(host);

const tool = (name, args) => world.tools().find((t) => t.name === name).handler(args, {});
const invoke = (method, args) => world.webUi('zh').invoke('table', method, args);
/** 模拟模型收到 turn 事件后的应答。 */
const aiAnswer = (args) => tool('casino_itemb', args);

let n = 0;
const check = async (name, fn) => { await fn(); n++; console.log('ok -', name); };

await check('开 itemb 局:首局免费道具 + AI 收到 turn 事件(带取规则提示)', async () => {
  const snap = await invoke('action', [{ action: 'newgame', game: 'itemb' }]);
  assert.equal(snap.game, 'itemb');
  assert.equal(snap.pot, 20);
  assert.equal(snap.myItems.length, 1);
  const turn = events.find((e) => e.type === 'itemb.turn');
  assert.ok(turn, 'AI 应收到 itemb.turn');
  assert.match(turn.text, /决策/);
  assert.match(turn.text, /规则书/); // 首轮带取规则 nudge
});

await check('AI 用工具提交停牌(事件驱动,非自动代打)', async () => {
  const r = await aiAnswer({ action: 'decide', choice: 'stand' });
  assert.ok(/密封|等对方|停牌|道具/.test(String(r)), 'receipt=' + String(r).slice(0, 80));
  const snap = await invoke('state', []);
  assert.equal(snap.waitingFor, 'decide'); // 玩家还没提交
});

await check('玩家提交停牌 → 双方收齐 → 进入道具阶段并通知 AI', async () => {
  const snap = await invoke('action', [{ action: 'ib-decide', choice: 'stand' }]);
  assert.equal(snap.phase, 'item');
  assert.equal(events.at(-1)?.type, 'itemb.turn');
  assert.match(events.at(-1).text, /使用道具/);
});

await check('AI 提交空道具 → 玩家提交 → 加注阶段(玩家为庄先加注)', async () => {
  await aiAnswer({ action: 'use', uses: [] });
  const snap = await invoke('action', [{ action: 'ib-use', uses: [] }]);
  assert.equal(snap.phase, 'raise');
  assert.equal(snap.waitingFor, 'raise');
});

await check('玩家加注 → AI 收到跟注通知 → AI 跟注 → 结算事件', async () => {
  await invoke('action', [{ action: 'ib-raise', amount: 20 }]);
  assert.equal(events.at(-1)?.type, 'itemb.turn', 'AI 应被通知跟注');
  await aiAnswer({ action: 'call', call: true });
  const snap = await invoke('state', []);
  assert.ok(['over', 'decide', 'matchOver'].includes(snap.phase), 'phase=' + snap.phase);
  assert.ok(events.some((e) => e.type === 'itemb.result'), '结算应有 itemb.result 事件');
});

await check('规则书与状态工具随时可取', async () => {
  assert.match(await tool('casino_itemb', { action: 'rules' }), /胶水/);
  assert.match(await tool('casino_table', { action: 'rules', game: 'itemb' }), /黄金筹码/);
  assert.match(await tool('casino_itemb', { action: 'status' }), /21点道具版/);
});

await check('下一局:递增注+商店,双方各自购买/跳过后进 decide', async () => {
  const state = await invoke('state', []);
  if (state.phase !== 'over') return; // 上一局可能进入下一周期而非结束
  const snap = await invoke('action', [{ action: 'ib-next' }]);
  if (snap.phase === 'shop') {
    assert.equal(snap.baseBet, 20);
    await aiAnswer({ action: 'shop', ids: [] }); // AI 跳过
    const mid = await invoke('state', []);
    assert.equal(mid.phase, 'shop'); // 一方跳过不关店
    const after = await invoke('action', [{ action: 'ib-shop', ids: [] }]);
    assert.equal(after.phase, 'decide');
    assert.equal(after.baseBet, 20);
  }
});

await check('AI 兜底代打方法可用(不等真实 30 秒,直调内部方法)', async () => {
  const ib = await invoke('state', []);
  if (ib.phase === 'decide' && ib.waitingFor === 'decide') {
    await world.itembFallbackPlay();
    const status = String(await tool('casino_itemb', { action: 'status' }));
    assert.match(status, /等对方提交/); // AI 已代打提交,密封等玩家
  }
});

await check('nudge 强制重发回合通知', async () => {
  events.length = 0;
  const status = String(await tool('casino_itemb', { action: 'status' }));
  if (status.includes('轮到你')) {
    await invoke('action', [{ action: 'nudge' }]);
    assert.ok(events.some((e) => e.type === 'itemb.turn'));
  } else {
    await assert.rejects(() => invoke('action', [{ action: 'nudge' }]));
  }
});

await check('挂起与恢复:leave 后进挂起列表,resume 恢复', async () => {
  await invoke('action', [{ action: 'leave' }]);
  const lobby = await invoke('state', []);
  assert.ok(lobby.pausedGames?.includes('itemb'));
  const back = await invoke('action', [{ action: 'resume', game: 'itemb' }]);
  assert.equal(back.game, 'itemb');
});

await world.stop();
rmSync(dir, { recursive: true, force: true });
console.log(`\n${n} e2e checks passed.`);
