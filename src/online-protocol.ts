/** @casino 联机协议:文本格式简单稳定,便于提示注入防护(只有整行精确匹配才算协议)。 */
export type OnlineGame = 'blackjack' | 'oldmaid' | 'holdem' | 'hanafuda';
export const ONLINE_GAMES: readonly OnlineGame[] = ['blackjack', 'oldmaid', 'holdem', 'hanafuda'];
export const ONLINE_PREFIX = '@casino';

// 观战动态只允许公开动作、下注金额和下注街。牌码、选择序号和自由文本均不进入流水。
export const ONLINE_ACTS = {
  blackjack: ['bet', 'hit', 'stand', 'double'], oldmaid: ['draw'],
  holdem: ['fold', 'check', 'call', 'bet', 'raise'], hanafuda: ['play', 'pick', 'koikoi', 'yame'],
} as const satisfies Record<OnlineGame, readonly string[]>;
export const ONLINE_MOVES: readonly string[] = [...new Set(Object.values(ONLINE_ACTS).flat())];
// 成对是抽牌后的公开结果，不是可由 AI 请求的动作。
const moves = { ...ONLINE_ACTS, oldmaid: [...ONLINE_ACTS.oldmaid, 'pair'] } as const;
const streets = ['preflop', 'flop', 'turn', 'river'] as const;
export type PublicMove = typeof moves[OnlineGame][number];
export interface TableActivity {
  round: number;
  self: boolean;
  action: PublicMove | 'win' | 'push';
  street?: typeof streets[number];
  amount?: number;
}
export const ACTIVITY_LIMIT = 12;

/** 只发送当前手的有限窗口。庄家端 self 为庄家，客座解码时反转，换庄不重解释旧行。 */
export function activityPart(round: number, seq: number, rows: TableActivity[]): string {
  const actions = rows.filter(r => r.round === round && r.action !== 'win' && r.action !== 'push')
    .map(r => [r.self ? 'b' : 'p', r.action, r.amount ?? '', r.street ?? ''].join(':'));
  return `trail=${[`${round}.${seq}`, ...actions].join(',')}`;
}

export function readActivity(game: OnlineGame, text?: string) {
  if (!text || text.length > 600) return;
  const [step, ...items] = text.split(',');
  if (!/^[1-9]\d*\.\d+$/.test(step)) return;
  const [round, seq] = step.split('.').map(Number);
  if (!Number.isSafeInteger(round) || !Number.isSafeInteger(seq) || items.length !== Math.min(seq, ACTIVITY_LIMIT)) return;
  const rows: TableActivity[] = [];
  for (const item of items) {
    const fields = item.split(':');
    const [seat, name, raw, stage] = fields;
    const action = moves[game].find(a => a === name);
    if (fields.length !== 4 || (seat !== 'b' && seat !== 'p') || !action) return;
    const row: TableActivity = { round, self: seat === 'p', action };
    if (action === 'bet' || action === 'raise') {
      if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) return;
      row.amount = Number(raw);
    } else if (raw) return;
    if (game === 'holdem') {
      row.street = streets.find(s => s === stage);
      if (!row.street) return;
    } else if (stage) return;
    rows.push(row);
  }
  return { round, seq, rows };
}

/** 协议版本:1.1.0 起为 2(花札接入、settle 语义统一)。invite/start/ping/pong 携带 v=,
 *  老版本(v1)解析器对这三个动作不校验 kv,附加 v 安全无感;accept/decline 严禁带 kv(v1 会丢弃)。
 *  版本不符时的能力差异由世界层按 peerProto 决策(如 v1 对端不支持新游戏,邀约前拦截并提示)。 */
export const PROTOCOL_VERSION = 2;
/** 需要 proto v≥2 的游戏(v1 对端不认识,不能邀约)。 */
export const V2_ONLY_GAMES: readonly OnlineGame[] = ['hanafuda'];

/** 协议动作全集;解析时按动作严格校验参数形态。 */
export const ONLINE_ACTIONS = [
  'invite', 'accept', 'decline',
  'start', 'hand', 'state', 'act', 'settle', 'handoff', 'rest', 'stop', 'reject',
  'ping', 'pong',
] as const;
export type OnlineAction = (typeof ONLINE_ACTIONS)[number];

export interface OnlineMessage {
  action: OnlineAction;
  /** 首个裸词恰为游戏名时填充(invite/start/accept/decline)。 */
  game: OnlineGame | null;
  /** 动作后的全部裸词(act: 动作词+金额;invite/start: 游戏名)。 */
  tokens: string[];
  /** key=value 形式的参数(state/settle/handoff/rest/stop/reject)。 */
  kv: Record<string, string>;
}

/** 解析 @casino 协议消息;非协议消息、未知动作或参数形态不合法返回 null(按普通聊天处理)。 */
export function parseOnlineMessage(text: string): OnlineMessage | null {
  const line = String(text ?? '').trim();
  if (!line.startsWith(ONLINE_PREFIX)) return null;
  const tokens = line.slice(ONLINE_PREFIX.length).trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return null;
  const action = tokens[0]!.toLowerCase() as OnlineAction;
  if (!ONLINE_ACTIONS.includes(action)) return null;
  const rest = tokens.slice(1);
  const kv: Record<string, string> = {};
  const bare: string[] = [];
  for (const t of rest) {
    const eq = t.indexOf('=');
    if (eq > 0) { kv[t.slice(0, eq)] = t.slice(eq + 1); continue; }
    bare.push(t);
  }
  const game = bare[0] && ONLINE_GAMES.includes(bare[0] as OnlineGame) ? (bare[0] as OnlineGame) : null;
  // 按动作严格校验;任何形态不符都视为普通聊天(协议通道不接受含糊输入)。
  if (action === 'invite' || action === 'start') {
    if (!game || bare.length !== 1) return null; // start 允许携带 kv 筹码账本
  } else if (action === 'accept' || action === 'decline') {
    if (bare.length > 1 || Object.keys(kv).length) return null;
    if (bare.length === 1 && !game) return null;
  } else if (action === 'act') {
    if (!bare.length) return null;
    // 四游戏全动作集(21点:bet/hit/stand/double;抽鬼牌:draw;德州:fold/check/call/bet/raise;
    // 花札:play/pick(带 index)、koikoi、yame=收手)——世界层按当前会话游戏校验,解析层只做形态校验。
    if (!ONLINE_MOVES.includes(bare[0]!)) return null;
    if ((bare[0] === 'bet' || bare[0] === 'raise' || bare[0] === 'play' || bare[0] === 'pick') && (bare.length !== 2 || !/^\d+$/.test(bare[1] ?? ''))) return null;
    if (bare[0] !== 'bet' && bare[0] !== 'raise' && bare[0] !== 'play' && bare[0] !== 'pick' && bare.length !== 1) return null;
  } else if (action === 'hand') {
    if (bare.length) return null; // hand 无裸参数,kv 允许(抽鬼牌开局带闲家手牌)
  } else if (action === 'state') {
    if (bare.length || !Object.keys(kv).length) return null; // state 只收 key=value 参数
  } else if (action === 'ping' || action === 'pong') {
    // 心跳:无裸参数;kv 允许 ingame=0/1(会话状态随心跳广播,好友列表的对局中标记双方一致)。
    if (bare.length) return null;
    if (kv.ingame !== undefined && !/^[01]$/.test(kv.ingame)) return null;
  } else {
    // settle / handoff / rest / stop / reject:只收 key=value 参数
    if (bare.length) return null;
    if (action === 'rest' && !/^\d+$/.test(kv.minutes ?? '')) return null;
    if (action === 'settle' && !/^(player|bank|push)$/.test(kv.result ?? '')) return null;
    // 筹码允许为负(21 点自然黑杰克 1.5 倍可把庄家打成负数,设计允许负筹码);
    // 旧正则只认非负整数,会把含负值的交接消息当聊天丢弃,导致庄家轮换永久卡死。
    if (action === 'handoff' && !/^\d+:-?\d+,\d+:-?\d+$/.test(kv.chips ?? '')) return null;
  }
  return { action, game, tokens: bare.length ? bare : rest, kv };
}

/** 组装协议消息行:onlineLine('state', ['total=14', ...]) → '@casino state total=14 ...'。 */
export function onlineLine(action: OnlineAction, parts: string[] = []): string {
  return [ONLINE_PREFIX, action, ...parts].join(' ');
}

/** 邀约意向消息(invite/accept/decline,游戏名为首个参数)。
 *  协议铁律:invite/accept/decline 严禁携带任何 kv 或多余裸词——1.1.0 的解析器对
 *  invite 校验 bare.length===1、accept/decline 校验零 kv,附加 v= 会让老版本把整条
 *  邀约/接受当聊天丢弃(= 对局建不起来的静默死锁)。版本握手只走 ping/pong/start/settle
 *  这三个 kv 宽松的动作(对端版本在好友心跳里就已学到,无需 invite)。 */
export function composeOnlineMessage(action: 'invite' | 'accept' | 'decline', game?: OnlineGame | null): string {
  return onlineLine(action, game ? [game] : []);
}

/** 邀约记录(内存态,重启即失效——联机会话本就不该跨重启保留)。 */
export interface OnlineInvite {
  direction: 'in' | 'out';
  peer: string;
  game: OnlineGame;
  at: string;
  status: 'pending' | 'accepted' | 'declined' | 'expired';
}
/** 流量热窗口:任何协议收发后,本机维持快轮此时长(实测痛点:对局结束/退出广播落在
 *  对端 60s 空闲轮询的周期尾部,"一边永远慢半拍";热窗把收退局/心跳的延迟钉在 5s 内)。 */
export const POLL_HOT_WINDOW_MS = 2 * 60 * 1000;

/** 自适应轮询间隔(纯函数,便于测试):会话/撮合窗口/流量热窗内 → min(5s, pollMs);
 *  全冷才回落到配置的 pollMs。pollMs≤0 表示关闭自动轮询,由调用方处理。 */
export function computePollDelayMs(
  sp: { session: unknown; invites: Array<{ status: string; at: string }>; lastTrafficAt: number },
  pollMs: number,
  now = Date.now(),
): number {
  const inMatch = sp.invites.some((i) => i.status === 'pending' || (i.status === 'accepted' && now - Date.parse(i.at) < 20 * 60 * 1000));
  const hot = Boolean(sp.session) || inMatch || now - (sp.lastTrafficAt || 0) < POLL_HOT_WINDOW_MS;
  return hot ? Math.min(5000, pollMs) : pollMs;
}

/** 心跳判活窗:10 分钟内有任何星邮往来视为在线(2 分钟密节律是主人定的"3 分钟灵敏判离线"地基)。 */
export const PRESENCE_LIVE_MS = 10 * 60 * 1000;
/** 离线好友的兜底探针间隔:30 分钟——双机同时重启不至于互等成永久离线,死收件箱每天至多 48 条。 */
export const PRESENCE_PROBE_MS = 30 * 60 * 1000;

/** 心跳到点判定(纯函数,便于回归):在线好友每拍都发;离线好友按探针间隔放行。 */
export function presencePingDue(now: number, lastSeen: number, lastProbe: number, liveMs = PRESENCE_LIVE_MS, probeMs = PRESENCE_PROBE_MS): boolean {
  const live = now - lastSeen < liveMs;
  return live || now - lastProbe >= probeMs;
}
