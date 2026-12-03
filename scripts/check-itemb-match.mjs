/** 整场通关模拟:随机 rng,模拟双方(含兜底启发式)打到一方筹码清零,验证无卡死、不变量成立。 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CasinoWorld } from '../src/world.ts';

const dir = mkdtempSync(join(tmpdir(), 'itemb-match-'));
const cfg = {
  startChips: 120, minBet: 10, maxBet: 200, holdemBlind: 10,
  dealerHitsSoft17: false, hanafudaRounds: 3, hanafudaSevenDouble: true,
  hanafudaNintendo: false, proactiveInvite: false,
  starpostEnabled: false, starpostBotId: '', starpostToken: '', starpostPollMs: 20000,
};
let seed = Number(process.env.ITEMB_SEED ?? 20261203);
const rng = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const events = [];
const host = { pushEvent: (e) => { events.push(e); }, getBotId: () => 'test' };
const world = new CasinoWorld({ cfg, timezone: 'Asia/Shanghai', dataDir: dir, botDir: dir, rng });
await world.start(host);
const invoke = (method, args) => world.webUi('zh').invoke('table', method, args);
const tool = (name, args) => world.tools().find((t) => t.name === name).handler(args, {});

await invoke('action', [{ action: 'newgame', game: 'itemb' }]);

/** 玩家启发式:点数<17 抽,否则停;道具阶段随机用 0-1 件;加注随机;跟注看筹码。 */
let steps = 0;
let rounds = 0;
let results = 0;
const MAX_STEPS = 400;

while (steps++ < MAX_STEPS) {
  const snap = await invoke('state', []);
  if (snap.phase === 'matchOver') break;
  const wf = snap.waitingFor;
  if (wf === 'shop') {
    const ids = snap.offers?.filter((o) => o.price <= snap.playerChips) ?? [];
    await invoke('action', [{ action: 'ib-shop', ids: rng() < 0.5 && ids.length ? [ids[0].item] : [] }]);
  } else if (wf === 'decide') {
    const total = (snap.playerCards ?? []).reduce((a, c) => a + (c.total ?? 0), 0);
    await invoke('action', [{ action: 'ib-decide', choice: total < 17 ? 'draw' : 'stand' }]);
  } else if (wf === 'item') {
    const mine = snap.myItems ?? [];
    const use = mine.length && rng() < 0.4 ? [{ item: mine[0], cardIndex: 0, ownIndex: 0, targetIndex: 1 }] : [];
    await invoke('action', [{ action: 'ib-use', uses: use }]);
  } else if (wf === 'glue') {
    await invoke('action', [{ action: 'ib-glue', index: rng() < 0.5 ? 0 : 1 }]);
  } else if (wf === 'raise') {
    const cap = snap.raise?.cap ?? 0;
    const tryAct = async (extra) => { try { await invoke('action', [{ action: 'ib-raise', ...extra }]); return true; } catch { return false; } };
    // 黄金筹码会强制庄家必须加注:先按意愿走,被引擎拒绝(违规)就换成合法动作重试。
    if (rng() < 0.5 && cap >= 10) { if (!await tryAct({ amount: Math.min(cap, snap.baseBet ?? 10) })) await tryAct({ amount: null }); }
    else if (!await tryAct({ amount: null })) await tryAct({ amount: Math.min(Math.max(10, cap), snap.baseBet ?? 10) });
  } else if (wf === 'call') {
    try { await invoke('action', [{ action: 'ib-call', call: rng() < 0.7 }]); } catch { await invoke('action', [{ action: 'ib-call', call: true }]); }
  } else if (snap.phase === 'over') {
    await invoke('action', [{ action: 'ib-next' }]);
    rounds++;
  } else if (snap.phase === 'decide' && !wf) {
    // AI 未提交,玩家已提交 → 等 AI;直调兜底推进(模拟模型超时)
    await world.itembFallbackPlay();
  } else if (!wf) {
    // 轮到 AI 的其他阶段 → 兜底代打
    await world.itembFallbackPlay();
  }
}

const final = await invoke('state', []);
const resultEvents = events.filter((e) => e.type === 'itemb.result');
const turnEvents = events.filter((e) => e.type === 'itemb.turn');
results = resultEvents.length;
rounds = final.itembHistory?.length ?? rounds;

// 断言不变量
assert.ok(steps < MAX_STEPS, `应在 ${MAX_STEPS} 步内结束整场(实际停在 phase=${final.phase})`);
assert.equal(final.phase, 'matchOver', `整场应结束,实际 phase=${final.phase}`);
assert.ok(rounds >= 2, `至少打完 2 局(实际 ${rounds} 局)`);
assert.ok(results >= 2, `至少 2 个结算事件(实际 ${results})`);
assert.ok(turnEvents.length >= 2, `AI 至少被通知 2 次(实际 ${turnEvents.length})`);
assert.ok(final.aiChips <= 0 || final.playerChips <= 0, `一方筹码应清零(ai=${final.aiChips}, player=${final.playerChips})`);
// 筹码守恒:pot=0,双方筹码之和=初始 240(道具刮刮乐/大乐透会加钱,只校验非负与 pot 清零)
assert.equal(final.pot, 0);
assert.ok(final.aiChips >= 0 && final.playerChips >= 0, '筹码不能为负');

console.log(`整场通关:${rounds} 局,${results} 次结算,${turnEvents.length} 次 AI 回合通知,${steps} 步;终局 ai=${final.aiChips} / player=${final.playerChips}`);
await world.stop();
rmSync(dir, { recursive: true, force: true });
console.log('match simulation passed.');
