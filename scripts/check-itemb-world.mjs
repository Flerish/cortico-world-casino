/** 端到端:用真实 CasinoWorld 开 itemb 局,驱动玩家动作 + AI 自动决策,校验快照与结算。 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CasinoWorld } from '../src/world.ts';

const dir = mkdtempSync(join(tmpdir(), 'itemb-world-'));
const cfg = {
  startChips: 1000, minBet: 10, maxBet: 200, holdemBlind: 10,
  dealerHitsSoft17: false, hanafudaRounds: 3, hanafudaSevenDouble: true,
  hanafudaNintendo: false, maxItems: 3, proactiveInvite: false,
  starpostEnabled: false, starpostBotId: '', starpostToken: '',
  starpostPollMs: 20000, itemLuck: 'light',
};
const host = { pushEvent: () => {}, getBotId: () => 'test' };
const world = new CasinoWorld({ cfg, timezone: 'Asia/Shanghai', dataDir: dir, botDir: dir, rng: () => 0.5 });
await world.start(host);

// 工具调用入口
const tool = (name, args) => world.tools().find((t) => t.name === name).handler(args, {});
// 面板入口
const invoke = (method, args) => world.webUi('zh').invoke('table', method, args);

let n = 0;
const check = async (name, fn) => { await fn(); n++; console.log('ok -', name); };

await check('大厅无局,开 itemb 后快照正确', async () => {
  const before = await invoke('state', []);
  assert.equal(before.game, null);
  const snap = await invoke('action', [{ action: 'newgame', game: 'itemb' }]);
  assert.equal(snap.game, 'itemb');
  assert.equal(snap.round, 1);
  assert.equal(snap.banker, 'player'); // rng=0.5 → banker='player'
  assert.equal(snap.baseBet, 10);
  assert.equal(snap.pot, 20);
  assert.equal(snap.myItems.length, 1);
});

await check('AI 自动提交决策后,玩家收到 decide 等待', async () => {
  const snap = await invoke('state', []);
  assert.equal(snap.waitingFor, 'decide');
  assert.equal(snap.phase, 'decide');
});

await check('玩家提交停牌 → 道具阶段 → AI 自动提交 → 玩家用道具', async () => {
  const snap = await invoke('action', [{ action: 'ib-decide', choice: 'stand' }]);
  assert.equal(snap.phase, 'item');
  assert.equal(snap.waitingFor, 'item');
});

await check('玩家提交空道具 → 加注阶段(庄家为玩家) → 玩家加注', async () => {
  const snap = await invoke('action', [{ action: 'ib-use', uses: [] }]);
  assert.equal(snap.phase, 'raise');
  assert.equal(snap.waitingFor, 'raise'); // 玩家是庄家,先加注
});

await check('玩家放弃加注 → 结算或下一周期', async () => {
  const snap = await invoke('action', [{ action: 'ib-raise', amount: 20 }]);
  assert.ok(['call','over'].includes(snap.phase), 'phase='+snap.phase); // AI 可能跟注或不跟
});

await check('玩家跟注 → 结算完成', async () => {
  if ((await invoke('state', [])).phase === 'call') {
    const snap = await invoke('action', [{ action: 'ib-call', call: true }]);
    assert.ok(['over', 'decide', 'matchOver'].includes(snap.phase), 'phase=' + snap.phase);
  }
});

await check('casino_itemb 工具 status/rules 可用', async () => {
  const status = await tool('casino_itemb', { action: 'status' });
  assert.match(status, /21点道具版/);
  const rules = await tool('casino_itemb', { action: 'rules' });
  assert.match(rules, /胶水/);
  assert.match(rules, /威士忌/);
});

await check('casino_table rules itemb 可用', async () => {
  const rules = await tool('casino_table', { action: 'rules', game: 'itemb' });
  assert.match(rules, /黄金筹码/);
});

await world.stop();
rmSync(dir, { recursive: true, force: true });
console.log(`\n${n} world checks passed.`);
