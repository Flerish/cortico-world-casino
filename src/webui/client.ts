/**
 * 月下牌桌的面板:棋牌游戏布局。绿呢桌面 + CSS 扑克牌面(手绘素材)+ 筹码 + 按阶段启用的按钮。
 * 文字按浏览器语言(ctx.language)出中英两份,见 webui/strings.ts。
 * 对 cortico/* 只允许 import type;运行时值由包自带(装载器规范)。
 */
import type { WebUiPanelContext } from 'cortico/web/shared/client-panel.ts';
import { cardEl, chipStackEl, chipsEl } from './ui-pieces.ts';
import { panelText, type PanelText } from './strings.ts';
import { buildRules, buildYaku } from './rules.ts';
import { HANAFUDA_SVG_DEFS, hanafudaCardSvg, hanafudaCardLabel } from './hanafuda-cards.ts';
import { hanafudaCardKey, hanafudaCardName } from '../hanafuda.ts';
import { bestPokerHand, formatCard, freshDeck } from '../cards.ts';
import { holdemBettingRange } from '../games/holdem/rules.ts';
import { itemDef, type ItemId } from '../item-blackjack.ts';

import type { SeatView, HanafudaCollectView, PanelSnapshot as Snapshot } from '../panel-types.ts';
// 场景与图标素材:esbuild 的 dataurl loader 内联成 data URI,面板不依赖外部文件。
import tableFeltUrl from './assets/table-felt.jpg';
import lobbyHeroUrl from './assets/lobby-hero.jpg';
import iconLocalUrl from './assets/icon-local.jpg';
import iconOnlineUrl from './assets/icon-online.jpg';

/** 装饰性图片:统一走 <img>,禁用拖拽,alt 留空避免读屏重复朗读旁边的标题。 */
function decoImg(url: string, className: string): HTMLImageElement {
  const img = document.createElement('img');
  img.src = url;
  img.className = className;
  img.alt = '';
  img.draggable = false;
  return img;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** 净盈亏的彩色小徽章(盈绿/亏红/平灰)。 */
function netBadge(net: number): HTMLElement {
  return el('span', `net-badge ${net > 0 ? 'up' : net < 0 ? 'down' : 'flat'}`, `${net >= 0 ? '+' : ''}${net}`);
}

/** 座位统计:胜/负/平 + 彩色净盈亏徽章(替代纯文本 statsLine)。 */
function statsEl(T: PanelText, seat: SeatView): HTMLElement {
  const span = el('span', 'seatstats');
  span.append(
    el('span', undefined, T.statsWLP(seat.wins, seat.losses, seat.pushes)),
    el('span', 'netwrap', `${T.netLabel} `),
    netBadge(seat.net),
  );
  return span;
}

/** 浮层的 Esc 关闭:每次渲染重建绑定,避免监听器堆积。 */
let escCleanup: (() => void) | null = null;
function bindEsc(close: () => void): void {
  escCleanup?.();
  const handler = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', handler);
  escCleanup = (): void => document.removeEventListener('keydown', handler);
}

/** 21 点庄家暗牌上一帧是否已亮(检测"翻开"的那一帧,好播翻牌动效)。 */
let prevHoleRevealedBJ = false;

function outcomePill(T: PanelText, outcome: string): HTMLElement {
  return el('span', `outcome-pill ${outcome}`, T.outcome[outcome] ?? outcome);
}

function showError(ctx: WebUiPanelContext, message: string): void {
  const box = ctx.root.querySelector('[data-error]');
  if (box) box.textContent = message;
}

async function send(ctx: WebUiPanelContext, T: PanelText, action: string, extra: Record<string, unknown> = {}): Promise<void> {
  // 观战是只读视角:面板复用的是单机牌桌渲染,按钮也会照常画出来。
  // 若不在这里拦住,点"下注/跟注/发牌"会把 action 发给本地牌桌(本地恰好开着同款游戏时等于串台操作)。
  if (current?.spectate) return;
  try {
    const state = await ctx.invoke<Snapshot>('action', [{ action, ...extra }]);
    render(ctx, state);
  } catch (err) {
    showError(ctx, err instanceof Error ? err.message : String(err));
  }
}

/** 界面本地状态:下注输入、折叠区、规则浮层、大厅搜索词与主菜单模式;换手时下注清零。 */
const ui = {
  bet: 0,
  historyOpen: false,
  rulesOpen: false,
  itembConfirm: null as { title: string; detail: string; phase: string | null; action: () => void } | null,
  /** 花札役种表浮层(与规则浮层互斥)。 */
  yakuOpen: false,
  progressOpen: false,
  activityOpen: false,
  matchOpen: false,
  lobbyQuery: '',
  /** 空桌时主菜单停留在哪个视图;一进对局就重置回菜单(返回大厅先见模式选择)。 */
  lobbyMode: 'menu' as 'menu' | 'local' | 'online',
  /** 联机页 1s 状态轮询句柄;离开联机页即清除,避免后台消耗。 */
  onlineTimer: null as number | null,
  /** 观战模式:点左侧 AI 名字进入,看两位 AI 的牌局实况;再点返回好友列表。 */
  spectate: false,
  /** 道具版点选位置:自己要改造/换出的牌索引、对方的牌索引(仅 item 阶段有效)。 */
  ibOwnIndex: 0,
  ibTargetIndex: 1,
  /** 道具阶段已选中的道具索引(按当前局面键去重;点牌/确认框重渲染时不丢选择)。 */
  ibItemPicked: new Set<number>(),
  ibItemKey: '',
  ibShopPicked: new Set<string>(),
  ibShopKey: '',
};
/** 最近一次渲染的快照,规则浮层开合时用它重渲染。 */
let current: Snapshot | null = null;
/** 最近一次非观战的真实快照(观战退出时回到联机页用它重渲染)。 */
let lastRealSnapshot: Snapshot | null = null;
/** 观战横幅持久元素(1s 重渲染后重新贴回,退出按钮常驻可点)。 */
let spectateBarEl: HTMLElement | null = null;
/** 上一次观战快照的 JSON(无变化时跳过整页重渲染,防闪烁/防按钮被频繁重建)。 */
let lastSpectateJson = '';

function bjResultBanner(T: PanelText, state: Snapshot): HTMLElement | null {
  const last = state.lastResult;
  if (!last || state.phase !== (state.spectate ? 'settled' : 'betting')) return null;
  const playerDelta = last.dealer === 'ai' ? last.delta : -last.delta;
  const banner = el('div', `banner ${last.surrendered ? 'lose' : playerDelta > 0 ? 'win' : playerDelta === 0 ? 'push' : 'lose'}`);
  // hands[0].outcome 描述的是"闲家"这一手的结果;我坐庄时闲家是对手,不能直接当成我的胜负。
  // 我这一侧的胜负以 playerDelta 为准,只有我当闲家时才保留黑杰克/爆牌等细分文案。
  const myOutcome = playerDelta > 0 ? 'win' : playerDelta < 0 ? 'lose' : 'push';
  const mainOutcome = last.hands.length > 1 ? myOutcome : (last.dealer === 'ai' ? last.hands[0]?.outcome ?? myOutcome : myOutcome);
  const pill = outcomePill(T, mainOutcome);
  const handsText = last.hands
    .map((h) => `${h.cards.join(' ')}(${T.outcome[h.outcome] ?? h.outcome})`)
    .join(' / ');
  const insText = last.insurance > 0 ? ` · ${T.chips} ${last.insurance}${last.insuranceWon ? ' ✓' : ' ✗'}` : '';
  const text = el('span', 'banner-text', `${T.roundLabel(last.round, '', '')} ${T.chips} ${last.bet}${insText} · ${handsText} vs ${last.dealerCards.join(' ')}`);
  const delta = el('span', `delta ${playerDelta >= 0 ? 'up' : 'down'}`, `${playerDelta >= 0 ? '+' : ''}${playerDelta}`);
  banner.append(pill, text, delta);
  return banner;
}

const latestLocalVersion = new WeakMap<WebUiPanelContext, number>();
const previousCardRects = new WeakMap<WebUiPanelContext, Map<string, DOMRect>>();
const seenHanafudaCards = new Set<string>();
const seenItembCards = new Set<string>();
const seenOldmaidPairs = new Set<string>();
const seenHanafudaReveals = new Set<string>();

function render(ctx: WebUiPanelContext, state: Snapshot): void {
  // 本地广播与 RPC 回执可能乱序；联机观战使用独立的轮询，不参与本地版本比较。
  if (!state.spectate) {
    if (!Number.isSafeInteger(state.version) || state.version < (latestLocalVersion.get(ctx) ?? 0)) return;
    latestLocalVersion.set(ctx, state.version);
  }
  current = state;
  if (!state.spectate) lastRealSnapshot = state;
  if (state.game !== 'blackjack' && state.game !== 'holdem') ui.bet = 0;
  const T = panelText(ctx.language);
  /** 联机观战时对面是本机之外另一位玩家(其 AI 代打),席位标签用「对方」而不是「AI」。 */
  const oppLabel = state.spectate ? T.online.peerLabel : T.ai;
  const root = ctx.root;
    const oldCardRects = previousCardRects.get(ctx) ?? new Map<string, DOMRect>();
  const cardRects = new Map<string, DOMRect>();
  root.replaceChildren();
  escCleanup?.();
  escCleanup = null;

  const style = el('style');
  style.textContent = `
    .casino-wrap { max-width: 560px; margin: 0 auto; position: relative; }
    .casino-topbar { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 8px; gap: 8px; flex-wrap: wrap; }
    .topbar-left { display: flex; align-items: center; gap: 8px; }
    .casino-title { font-weight: 800; font-size: 15px; letter-spacing: 1px; }
    .casino-round { opacity: .75; font-size: 12px; }
    .rules-btn { border: 1px solid rgba(0,0,0,.28); background: linear-gradient(180deg, #f8f2e1, #e2dac2);
      border-radius: 999px; padding: 3px 12px; font-size: 12px; cursor: pointer; font-weight: 600; flex: none;
      color: #26200e; box-shadow: 0 1px 4px rgba(0,0,0,.22), inset 0 1px rgba(255,255,255,.7);
      transition: filter .12s ease, transform .1s ease; }
    .rules-btn:hover { filter: brightness(1.06); transform: translateY(-1px); }
    .rules-overlay { position: absolute; inset: 0; background: rgba(8,12,9,.74); z-index: 6;
      display: flex; align-items: flex-start; justify-content: center; padding: 16px; overflow: auto;
      border-radius: 12px; }
    .rules-card { background: #f7f3e6; color: #2c2820; border-radius: 12px; max-width: 470px; width: 100%;
      padding: 14px 18px 12px; font-size: 13px; line-height: 1.55; box-shadow: 0 6px 24px rgba(0,0,0,.5);
      max-height: calc(100% - 4px); overflow-y: auto; }
    .rules-card h4 { margin: 10px 0 4px; font-size: 13px; color: #8a3030; }
    .rules-card h4:first-child { margin-top: 2px; }
    .rules-card ul { margin: 2px 0 2px 18px; padding: 0; }
    .rules-card li { margin: 2px 0; }
    .rules-card p { margin: 4px 0; }
    .yaku-card { max-width: 500px; }
    .yaku-section { color: #8a3030; }
    .yaku-row { display: flex; gap: 10px; align-items: flex-start; margin: 6px 0; padding: 6px 8px;
      background: rgba(0,0,0,.06); border-radius: 8px; }
    .yaku-cards { display: flex; gap: 4px; flex: none; padding-top: 2px; }
    .yaku-cards .hcard { width: 26px; height: 44px; }
    .yaku-info { flex: 1 1 auto; min-width: 0; }
    .yaku-name { display: flex; align-items: baseline; gap: 8px; }
    .yaku-name > span:first-child { font-weight: 800; font-size: 13.5px; }
    .yaku-pts { font-size: 11px; font-weight: 700; color: #8a3030;
      background: rgba(138,48,48,.1); border-radius: 999px; padding: 1px 9px; }
    .yaku-desc { font-size: 11.5px; line-height: 1.55; opacity: .85; margin-top: 2px; }
    .yaku-note { font-size: 11.5px; opacity: .85; background: rgba(138,48,48,.07);
      border-radius: 8px; padding: 6px 9px; }
    .rules-close { margin-top: 10px; width: 100%; padding: 8px; border-radius: 8px;
      border: 1px solid rgba(0,0,0,.25); background: #c8a44a; font-weight: 700; cursor: pointer; }
    /* 牌桌:月色呢面素材打底 + 压暗蒙层保证文字对比;素材加载失败时退回纯 CSS 渐变。 */
    .felt { border-radius: 16px; border: 7px solid #3d2717; background:
      linear-gradient(180deg, rgba(8,26,18,.26) 0%, rgba(4,14,10,.44) 100%), url(${tableFeltUrl}) center / cover no-repeat,
      radial-gradient(ellipse at 50% 38%, #208652 0%, #14603a 55%, #0c4527 100%);
      box-shadow: inset 0 0 0 1px rgba(240,212,122,.24), inset 0 0 60px rgba(0,0,0,.5), 0 4px 14px rgba(0,0,0,.32);
      padding: 14px 14px 12px; color: #f4efe2; }
    .seat { display: flex; flex-direction: column; align-items: center; gap: 6px; }
    .seat-head { display: flex; align-items: center; gap: 8px; font-size: 13px; }
    .seat-role { background: rgba(0,0,0,.36); border: 1px solid rgba(240,212,122,.28); padding: 1px 9px;
      border-radius: 999px; font-size: 11px; }
    .seatstats { font-size: 11px; opacity: .7; }
    .hands { display: flex; gap: 10px; flex-wrap: wrap; justify-content: center; }
    .hand { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 5px 7px;
      border-radius: 8px; border: 1px solid transparent; }
    .hand.active { border-color: rgba(244,239,226,.65); background: rgba(0,0,0,.18); }
    .cards { display: flex; gap: 7px; min-height: 76px; align-items: center; flex-wrap: wrap; justify-content: center; }
    .pcard { width: 52px; height: 73px; border-radius: 6px; position: relative; flex: none; overflow: hidden;
      background: #14120d; box-shadow: 0 2px 6px rgba(0,0,0,.5), 0 0 0 1px rgba(0,0,0,.3); }
    .pcard.pickable { cursor: pointer; transition: transform .12s ease, box-shadow .12s ease; }
    .pcard.pickable:hover { transform: translateY(-6px); box-shadow: 0 6px 12px rgba(0,0,0,.55);
      outline: 2px solid rgba(244,239,226,.75); }
    .cardimg { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: fill; display: block; }
    .idx { position: absolute; top: 3px; left: 5px; line-height: 1; text-align: center;
      text-shadow: 0 1px 0 rgba(255,255,255,.5); }
    .idx-flip { top: auto; left: auto; bottom: 3px; right: 5px; transform: rotate(180deg); }
    .idx-rank { font-size: 14px; font-weight: 800; font-family: Georgia, 'Times New Roman', serif; letter-spacing: -.5px; }
    .idx-suit { font-size: 11px; }
    .idx-black { color: #1d2f55; } .idx-red { color: #a52a35; }
    .pip { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
      font-size: 30px; text-shadow: 0 1px 0 rgba(255,255,255,.5); }
    .pcard.joker { }
    .total-pill { background: rgba(0,0,0,.38); border: 1px solid rgba(244,239,226,.22); border-radius: 999px;
      padding: 2px 12px; font-size: 12px; }
    .pot { display: flex; justify-content: center; margin: 10px 0; }
    .pot-inner { background: rgba(0,0,0,.36); border: 1px solid rgba(240,212,122,.42); border-radius: 12px;
      padding: 5px 20px; font-size: 12px; text-align: center; box-shadow: 0 2px 8px rgba(0,0,0,.25); }
    .pot-num { font-size: 17px; font-weight: 700; }
    .banner { border-radius: 10px; padding: 8px 12px; margin: 10px 0; font-size: 13px; display: flex;
      justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
    .banner.win { background: #16452c; color: #9fe6bd; border: 1px solid #2c7a4b; }
    .banner.lose { background: #4d1f28; color: #f0b9c4; border: 1px solid #a33848; }
    .banner.push { background: #3c3a30; color: #e6dfc8; border: 1px solid #77735f; }
    .banner.wait { background: #27354d; color: #bcd0f0; border: 1px solid #46618f; }
    .banner-text { flex: 1 1 auto; }
    .hidden-reveal { margin: 6px 0 10px; font-size: 12px; opacity: .85; text-align: center;
      background: rgba(0,0,0,.30); border-radius: 999px; padding: 4px 14px; display: inline-block; width: 100%;
      box-sizing: border-box; }
    .outcome-pill { border-radius: 999px; padding: 2px 10px; font-size: 12px; font-weight: 700; flex: none; }
    .outcome-pill.win, .outcome-pill.blackjack { background: #2c7a4b; color: #fff; }
    .outcome-pill.lose, .outcome-pill.bust { background: #a33848; color: #fff; }
    .outcome-pill.push { background: #77735f; color: #fff; }
    .outcome-pill.surrender { background: #4a4438; color: #fff; }
    .delta { font-weight: 700; flex: none; }
    .delta.up { color: #9fe6bd; } .delta.down { color: #f0b9c4; }
    .btnrow { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
    .btnrow button { flex: 1 1 100px; padding: 10px 6px; font-size: 14px; border-radius: 9px;
      border: 1px solid rgba(0,0,0,.28); background: linear-gradient(180deg, #f8f2e1, #e2dac2); cursor: pointer;
      font-weight: 600; color: #26200e; box-shadow: 0 2px 5px rgba(0,0,0,.28), inset 0 1px rgba(255,255,255,.75);
      transition: transform .1s ease, filter .12s ease, box-shadow .12s ease; }
    .btnrow button:hover:not(:disabled) { filter: brightness(1.06); transform: translateY(-1px);
      box-shadow: 0 4px 10px rgba(0,0,0,.34), inset 0 1px rgba(255,255,255,.75); }
    .btnrow button:active:not(:disabled) { transform: translateY(1px); box-shadow: 0 1px 3px rgba(0,0,0,.3); }
    .btnrow button:disabled { opacity: .45; cursor: default; }
    .btnrow button.primary { background: linear-gradient(180deg, #e4c36b, #be973a); color: #26200e;
      border-color: rgba(0,0,0,.32); }
    .btnrow button.danger { background: linear-gradient(180deg, #cb5868, #a73747); color: #fff; }
    .btnrow button:focus-visible, .rules-btn:focus-visible { outline: 2px solid #f0d47a; outline-offset: 2px; }
    .lobby { padding: 18px 16px 16px; display: flex; flex-direction: column; gap: 12px; }
    .lobby-head { text-align: center; margin-bottom: 2px; flex: none; }
    /* 大厅横幅:月夜牌室插画,标题压在图片下缘;图片加载失败时只剩文字也不影响操作。 */
    .lobby-hero { position: relative; flex: none; border-radius: 14px; overflow: hidden;
      border: 1px solid rgba(240,212,122,.38); box-shadow: 0 6px 18px rgba(0,0,0,.45); }
    .lobby-hero img { display: block; width: 100%; height: 172px; object-fit: cover; object-position: center 40%; }
    .lobby-hero::after { content: ''; position: absolute; inset: 0; pointer-events: none;
      background: linear-gradient(180deg, rgba(4,10,8,.04) 0%, rgba(4,10,8,.28) 50%, rgba(4,10,8,.9) 100%); }
    .lobby-hero .lobby-head { position: absolute; z-index: 1; left: 14px; right: 14px; bottom: 10px;
      text-align: left; margin: 0; }
    .lobby-hero .lobby-suits { font-size: 14px; letter-spacing: 8px; text-indent: 0; }
    .lobby-hero .lobby-title { text-shadow: 0 2px 8px rgba(0,0,0,.75); }
    .lobby-hero .lobby-sub { opacity: .9; text-shadow: 0 1px 4px rgba(0,0,0,.75); }
    .lobby-search { flex: none; display: flex; align-items: center; gap: 8px; background: rgba(0,0,0,.30);
      border: 1px solid rgba(244,239,226,.20); border-radius: 999px; padding: 7px 14px; }
    .lobby-search:focus-within { border-color: rgba(244,239,226,.55); }
    .lobby-search .search-icon { font-size: 13px; opacity: .6; flex: none; }
    .lobby-search input { flex: 1 1 auto; min-width: 0; background: none; border: none; outline: none;
      color: #f4efe2; font-size: 13px; font-family: inherit; }
    .lobby-search input::placeholder { color: rgba(244,239,226,.45); }
    .lobby-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; display: flex; flex-direction: column;
      gap: 10px; padding-right: 2px; max-height: 52vh; }
    .lobby-empty { text-align: center; font-size: 12px; opacity: .6; padding: 14px 0; }
    .mode-grid { display: flex; flex-direction: column; gap: 10px; }
    .mode-icon { width: 64px; height: 64px; flex: none; border-radius: 15px; overflow: hidden;
      box-shadow: 0 3px 10px rgba(0,0,0,.45); }
    .mode-icon img { display: block; width: 100%; height: 100%; object-fit: cover; }
    .lobby-backrow { flex: none; display: flex; }
    .wip { text-align: center; padding: 34px 16px; }
    .wip-icon { font-size: 40px; }
    .wip-title { font-size: 17px; font-weight: 800; margin: 10px 0 6px; letter-spacing: 2px; }
    .wip-desc { font-size: 13px; opacity: .8; line-height: 1.6; max-width: 380px; margin: 0 auto 14px; }
    .online-grid { display: flex; gap: 10px; align-items: stretch; }
    .online-status { flex: none; width: 42%; display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
    .online-friends { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
    .online-status-title, .online-friends-title { font-size: 12px; font-weight: 700; opacity: .75; letter-spacing: 1px; }
    .online-badge { font-size: 15px; font-weight: 800; padding: 2px 10px; border-radius: 10px; }
    .online-badge-idle { background: rgba(127,127,127,.18); }
    .online-badge-play { background: rgba(212,175,55,.25); color: #b8860b; }
    .online-badge-rest { background: rgba(70,130,180,.22); color: #4682b4; }
    .online-status-line { font-size: 12px; opacity: .85; line-height: 1.5; word-break: break-all; }
    .online-stop { margin-top: 4px; padding: 4px 12px; font-size: 12px; background: rgba(178,34,34,.14); border: 1px solid rgba(178,34,34,.4); border-radius: 8px; cursor: pointer; }
    .friend-row { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 8px; background: rgba(255,255,255,.5); }
    .friend-offline { opacity: .45; }
    .friend-ingame { background: rgba(212,175,55,.16); }
    .dot { flex: none; width: 10px; height: 10px; border-radius: 50%; }
    .dot-online { background: #2e8b57; box-shadow: 0 0 0 2px rgba(46,139,87,.18); }
    .dot-offline { background: #9a9a9a; }
    .dot-ingame { background: #e6b422; box-shadow: 0 0 0 2px rgba(230,180,34,.25); }
    .friend-name { font-size: 13px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .friend-id { font-size: 11px; opacity: .6; flex: 1; text-align: right; }
    .friend-invite { flex: none; width: 26px; height: 26px; border-radius: 50%; border: 1px solid rgba(0,0,0,.25); background: rgba(255,255,255,.6); font-size: 15px; line-height: 1; cursor: pointer; font-weight: 700; }
    .friend-invite:hover { background: rgba(212,175,55,.3); }
    .online-game-row { flex-wrap: wrap; }
    .online-status-clickable { cursor: pointer; }
    .online-status-clickable:hover { opacity: .75; text-decoration: underline; }
    .spec-section { font-size: 12px; font-weight: 700; opacity: .8; margin-top: 6px; }
    .spec-cards { display: flex; gap: 6px; flex-wrap: wrap; min-height: 30px; align-items: center; }
    .spec-card { display: inline-flex; padding: 4px 8px; border-radius: 6px; background: rgba(255,255,255,.75); border: 1px solid rgba(0,0,0,.2); font-size: 14px; font-weight: 700; }
    .spec-red { color: #c0392b; }
    .spec-total { font-size: 13px; opacity: .8; }
    .spec-sub { font-size: 12px; opacity: .8; margin-top: 4px; }
    .spec-rest { font-size: 12px; color: #4682b4; margin-top: 4px; }
    .spec-result { font-size: 12px; font-weight: 700; color: #b8860b; margin-top: 6px; }
    .lobby-suits { font-size: 15px; letter-spacing: 10px; text-indent: 10px; }
    .lobby-suits .ls-black { color: #eae4d2; }
    .lobby-suits .ls-red { color: #f0a3a3; }
    .lobby-title { font-size: 20px; font-weight: 800; letter-spacing: 3px; margin-top: 3px; }
    .lobby-sub { font-size: 12px; opacity: .7; margin-top: 2px; }
    .game-card { display: flex; gap: 12px; align-items: center; background: rgba(0,0,0,.36);
      border: 1px solid rgba(240,212,122,.26); border-radius: 12px; padding: 10px 12px;
      transition: border-color .15s ease, transform .15s ease, box-shadow .15s ease; }
    .game-card:hover { border-color: rgba(240,212,122,.62); transform: translateY(-2px);
      box-shadow: 0 6px 16px rgba(0,0,0,.42); }
    .lobby-cards { min-height: 0; gap: 5px; flex: none; width: 109px; justify-content: center; }
    .game-card .pcard { width: 33px; height: 46px; border-radius: 4px; }
    .game-card .idx { top: 2px; left: 3px; }
    .game-card .idx-rank { font-size: 9px; }
    .game-card .idx-suit { font-size: 7px; }
    .game-card .pip { font-size: 15px; }
    .lobby-cards .pcard.tilt { transform: rotate(7deg) translateY(-2px); }
    .hcard { width: 56px; height: 93px; flex: none; position: relative; border-radius: 5px;
      background: #14120d; box-shadow: 0 2px 5px rgba(0,0,0,.45); }
    .hcard svg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
    .hcard.mini { width: 33px; height: 55px; border-radius: 4px; }
    .oldmaid-pair { display: inline-flex; gap: 2px; padding: 3px 5px; margin: 2px; border-radius: 8px; background: rgba(240,212,122,.14); }
    .oldmaid-pair .pcard { width: 34px; height: 48px; }
    .hcard.mini.tilt { transform: rotate(7deg) translateY(-2px); }
    .ib-mini { width: 33px; height: 46px; display: flex; align-items: center; justify-content: center;
      font-size: 20px; border-radius: 4px; background: rgba(244,239,226,.12); color: #f4efe2; }
    .ib-table { position: relative; isolation: isolate; display: flex; flex-direction: column; gap: 12px; align-items: stretch; padding: 14px 12px 12px;
      border: 1px solid rgba(236,207,139,.5); border-radius: 20px; overflow: hidden;
      background: linear-gradient(160deg, rgba(74,48,10,.34), rgba(6,20,14,.5)), url(${tableFeltUrl}) center / cover no-repeat,
        radial-gradient(ellipse at 50% 48%, rgba(38,139,83,.9) 0%, rgba(20,96,58,.96) 60%, rgba(10,61,38,.98) 100%);
      box-shadow: inset 0 0 44px rgba(0,0,0,.3), 0 5px 16px rgba(0,0,0,.22); }
    .ib-table::before { content: ''; position: absolute; z-index: -1; inset: 8px; border: 1px solid rgba(240,212,122,.2); border-radius: 14px; pointer-events: none; }
    .ib-head { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; color: #d8d2bf; font-size: 12px; }
    .ib-head > span { background: rgba(0,0,0,.24); border: 1px solid rgba(244,239,226,.18); border-radius: 999px; padding: 5px 11px; box-shadow: 0 2px 5px rgba(0,0,0,.12); }
    .ib-round, .ib-pot { color: #f0d47a; font-weight: 700; }
    .ib-carry { color: #f2aaa1; }
    .ib-phase { align-self: center; max-width: 100%; text-align: center; color: #fff4ce; font-size: 12px; font-weight: 700;
      background: rgba(0,0,0,.38); border: 1px solid rgba(240,212,122,.45); border-radius: 999px; padding: 7px 16px; box-shadow: 0 3px 9px rgba(0,0,0,.18); }
    .ib-cards { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; justify-content: center; width: 100%; position: relative; }
    .ib-side { min-width: 0; position: relative; display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 11px 8px 9px;
      background: linear-gradient(145deg, rgba(5,35,23,.32), rgba(0,0,0,.12)); border: 1px solid rgba(244,239,226,.2); border-radius: 14px;
      box-shadow: inset 0 1px rgba(255,255,255,.06), 0 4px 10px rgba(0,0,0,.12); }
    .ib-side::before { content: ''; position: absolute; top: 0; left: 18%; right: 18%; height: 2px; border-radius: 0 0 4px 4px; background: linear-gradient(90deg, transparent, rgba(240,212,122,.65), transparent); }
    .ib-side-title { color: #f0e8d4; font-size: 12px; font-weight: 800; letter-spacing: .5px; text-shadow: 0 1px 3px rgba(0,0,0,.5); }
    .ib-card-row { display: flex; gap: 6px; flex-wrap: wrap; justify-content: center; }
    .ib-side-hint { color: #f0d47a; font-size: 10px; min-height: 14px; text-align: center; }
    .ib-wallet { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; width: 100%; }
    .ib-item-line { min-width: 0; padding: 8px 10px; border-radius: 9px; background: linear-gradient(135deg, rgba(1,26,18,.34), rgba(0,0,0,.18)); border: 1px solid rgba(244,239,226,.1); font-size: 11px; line-height: 1.5; box-shadow: inset 0 1px rgba(255,255,255,.04); }
    .ib-wallet { padding-top: 2px; }
    .ib-receipt { grid-column: 1 / -1; }
    .ib-controls-panel { display: flex; flex-direction: column; gap: 8px; width: 100%; padding: 12px; box-sizing: border-box;
      border: 1px solid rgba(244,239,226,.2); border-radius: 14px; background: linear-gradient(145deg, rgba(2,30,20,.36), rgba(0,0,0,.24));
      box-shadow: inset 0 1px rgba(255,255,255,.05), 0 4px 12px rgba(0,0,0,.1); }
    .ib-controls-title { color: #f0d47a; font-size: 11px; font-weight: 800; letter-spacing: .3px; }
    .ib-controls { display: flex; gap: 7px; flex-wrap: wrap; justify-content: center; }
    .ib-controls button { flex: 1 1 100px; min-height: 38px; padding: 8px 10px; border-radius: 9px; border: 1px solid rgba(0,0,0,.25);
      background: #efe9d8; color: #26200e; cursor: pointer; font-weight: 700; font-size: 12px; }
    .ib-controls button.primary { background: #c8a44a; }
    .ib-controls button.danger { background: #b34355; color: #fff; }
    .ib-controls button:disabled { opacity: .45; cursor: default; }
    .ib-confirm-overlay { position: absolute; inset: 0; z-index: 8; display: flex; align-items: center; justify-content: center;
      padding: 16px; background: rgba(8,12,9,.78); border-radius: 12px; }
    .ib-confirm-card { width: 100%; max-width: 390px; padding: 16px; border-radius: 12px; background: #f7f3e6; color: #2c2820;
      box-shadow: 0 8px 28px rgba(0,0,0,.55); }
    .ib-confirm-title { margin: 0 0 8px; color: #8a3030; font-size: 16px; }
    .ib-confirm-detail { font-size: 13px; line-height: 1.55; }
    .ib-confirm-actions { display: flex; gap: 8px; margin-top: 14px; }
    .ib-confirm-actions button { flex: 1; min-height: 40px; border: 1px solid rgba(0,0,0,.25); border-radius: 9px;
      background: #efe9d8; color: #26200e; cursor: pointer; font-weight: 700; }
    .ib-confirm-actions button.primary { background: #c8a44a; }
    .ib-shop-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(135px, 1fr)); gap: 8px; }
    .ib-shop-card { display: flex; flex-direction: column; align-items: flex-start; gap: 5px; min-height: 90px; text-align: left; }
    .ib-shop-card.sel { background: #f5dfa0; }
    .ib-shop-name { font-size: 13px; font-weight: 800; }
    .ib-shop-price { font-size: 11px; color: #6b5317; }
    .ib-shop-effect { font-size: 10px; line-height: 1.4; font-weight: 500; }
    .ib-shop-summary { text-align: center; font-size: 12px; color: #fff4ce; font-weight: 700; }
    .ib-shop-capacity { text-align: center; font-size: 11px; color: #ded7c7; }
    .ib-shop-discard { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; align-items: center; }
    .ib-shop-discard button { flex: 1 1 auto; }
    .ib-face-rule { text-align: center; color: #d8d2bf; font-size: 10px; }
    .ib-card-state { font-size: 8px; letter-spacing: .4px; color: #6c5b37; }
    .ib-card.hidden .ib-card-state { color: #f4efe2; }
    .ib-card.face-up { border: 2px solid #e0bf62; }
    .ib-card.hidden { border: 2px solid #8bb5df; }
    .ib-controls .sel { outline: 2px solid #f0d47a; background: rgba(240,212,122,.22); }
    .ib-controls .ib-offer { flex: 1 1 125px; }
    .ib-controls-hint { color: #ded7c7; font-size: 12px; line-height: 1.5; text-align: center; }
    .ib-preview { color: #fff0b5; background: rgba(0,0,0,.3); border: 1px solid rgba(240,212,122,.35); border-radius: 8px; padding: 7px 10px; text-align: center; font-size: 12px; }
    .ib-preview.warning { color: #ffd0c7; border-color: rgba(230,110,90,.7); background: rgba(100,25,20,.35); }
    .ib-mod-badge { position: absolute; bottom: 3px; left: 50%; transform: translateX(-50%); white-space: nowrap; font-size: 9px; font-weight: 800; color: #fff4c5; background: #9d5d12; border-radius: 999px; padding: 1px 5px; box-shadow: 0 1px 5px rgba(0,0,0,.45); }
    .ib-card.modified .ib-card-total { font-size: 14px; color: #a04418; animation: itemPulse .75s ease-out 1; }
    .ib-receipt { color: #fff0b5; background: linear-gradient(135deg, rgba(111,76,19,.72), rgba(0,0,0,.32)); border: 1px solid rgba(240,212,122,.7); box-shadow: 0 0 0 2px rgba(240,212,122,.12), 0 4px 12px rgba(0,0,0,.32); padding: 9px 12px; border-radius: 9px; }
    .ib-receipt-line { font-size: 14px; line-height: 1.5; font-weight: 700; }
    .ib-receipt-line + .ib-receipt-line { border-top: 1px solid rgba(240,212,122,.22); margin-top: 4px; padding-top: 4px; }
    @keyframes itemPulse { 0% { transform: scale(1); text-shadow: none; } 45% { transform: scale(1.28); text-shadow: 0 0 12px #ffd778; } 100% { transform: scale(1); text-shadow: none; } }
    @keyframes receiptArrive { from { opacity: .45; transform: translateY(5px); box-shadow: 0 0 0 4px rgba(240,212,122,.38); } to { opacity: 1; transform: none; } }
    .ib-receipt.arrive { animation: receiptArrive .55s ease-out 1; }
    @media (prefers-reduced-motion: reduce) { .ib-card.modified .ib-card-total, .ib-receipt.arrive { animation: none; } }
    .ib-offer { font-variant-numeric: tabular-nums; display: flex; flex-direction: column; gap: 3px; align-items: center; }
    .ib-offer-name { font-weight: 800; }
    .ib-offer-effect { font-size: 12px; line-height: 1.35; color: #fff0b5; }
    .ib-wait { color: #ded7c7; font-size: 12px; }
    .ib-card { width: 56px; height: 78px; position: relative; border-radius: 6px; background: linear-gradient(145deg, #fffdf4, #e8dec7); color: #16221a;
      display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px;
      box-shadow: 0 4px 9px rgba(0,0,0,.42), inset 0 0 0 1px rgba(255,255,255,.85); font-size: 15px; font-weight: 700; transition: transform .14s ease, box-shadow .14s ease; }
    .ib-card.pickable:hover { transform: translateY(-3px); box-shadow: 0 7px 12px rgba(0,0,0,.42), inset 0 0 0 1px rgba(255,255,255,.85); }
    .ib-card.hidden { background: repeating-linear-gradient(45deg, #24405a, #24405a 6px, #1c3249 6px, #1c3249 12px);
      color: #f4efe2; border: 1px solid rgba(244,239,226,.35); }
    .ib-card-total { font-size: 11px; color: #a33; }
    .ib-card.pickable { cursor: pointer; outline: 1px dashed rgba(240,212,122,.45); }
    .ib-card.sel { outline: 2px solid #f0d47a; box-shadow: 0 0 0 3px rgba(240,212,122,.25), 0 3px 8px rgba(0,0,0,.45); }
    .ib-total { font-size: 13px; color: #f0d47a; font-weight: 700; }
    .ib-items { display: flex; flex-direction: column; gap: 4px; align-items: center; color: #d8d2bf; font-size: 12px; }
    .ib-receipt { color: #f0d47a; background: rgba(0,0,0,.25); padding: 6px 12px; border-radius: 6px; }
    .ib-receipt-line { font-size: 11px; }
    @media (max-width: 420px) {
      .ib-table { padding: 10px 7px 8px; border-radius: 15px; }
      .ib-table::before { inset: 5px; border-radius: 11px; }
      .ib-cards { gap: 7px; }
      .ib-side { padding: 8px 3px; }
      .ib-card { width: 46px; height: 66px; font-size: 13px; }
      .ib-table { gap: 9px; }
      .ib-controls-panel { padding: 8px; }
      .ib-shop-grid { grid-template-columns: 1fr; }
      .ib-shop-card { min-height: 0; }
    }
    .ib-result { color: #fff2c6; font-size: 14px; font-weight: 800;
      background: linear-gradient(135deg, rgba(240,212,122,.2), rgba(0,0,0,.22)); border: 1px solid rgba(240,212,122,.5);
      border-radius: 12px; padding: 9px 14px; text-align: center; box-shadow: 0 4px 12px rgba(0,0,0,.18); }

    .hcard.pickable { cursor: pointer; transition: transform .12s ease, box-shadow .12s ease; }
    .hcard.pickable:hover { transform: translateY(-6px); box-shadow: 0 6px 12px rgba(0,0,0,.55);
      outline: 2px solid rgba(244,239,226,.75); }
    .hcard[data-tip] { position: relative; }
    .hcard[data-tip]:hover::after {
      content: attr(data-tip); position: absolute; left: 50%; transform: translateX(-50%);
      bottom: -27px; z-index: 40; white-space: nowrap; pointer-events: none;
      background: rgba(10,14,11,.9); color: #f4efe2; font-size: 11px; font-weight: 600;
      padding: 3px 10px; border-radius: 999px; box-shadow: 0 3px 8px rgba(0,0,0,.5);
      border: 1px solid rgba(244,239,226,.35);
    }
    .hcard.hf-back { width: 30px; height: 50px; }
    .hf-field { min-height: 100px; }
    .hf-field .hcard.hf-match { outline: 3px solid #ffd778; outline-offset: 2px; box-shadow: 0 0 12px #ffa73591; }
    .he-best { display: grid; gap: 5px; }
    .he-best .best-self, .he-best .best-peer { border-left: 4px solid #dfac43; padding-left: 8px; }
    .he-best .best-peer { border-color: #66baf1; }
    .cards > .best-self { outline: 3px solid #ffce64; outline-offset: 1px; }
    .cards > .best-peer { box-shadow: 0 0 0 3px #72c7ff; }
    .cards > .best-self.best-peer { box-shadow: 0 0 0 6px #72c7ff; }
    .table-notes { margin: 9px 0; padding: 8px 12px; border: 1px solid #a88c524a; border-radius: 10px; font-size: 13px; line-height: 1.65; }
    .table-notes summary { cursor: pointer; font-weight: 600; }
    .table-activity ol { list-style: none; padding: 0; margin: 6px 0 0; max-height: 13em; overflow-y: auto; }
    .table-activity li { padding: 3px 0; border-top: 1px solid #a88c522a; }
    .hf-progress-list { display: grid; grid-template-columns: repeat(auto-fit,minmax(140px,1fr)); gap: 5px 12px; margin-top: 6px; }
    .hf-progress-list span { border-bottom: 1px solid #a88c522a; }
    .hf-progress-list strong, .hf-preview { color: #ffdf92; background: #203c34; border-radius: 6px; padding: 3px 9px; }
    .hf-preview { text-align: center; margin: 8px 0; font-size: 13px; }
    .hf-field .hcard.hf-pick { outline: 2px dashed rgba(240,210,100,.7); }
    .hf-collect { display: flex; gap: 10px; justify-content: center; flex-wrap: wrap;
      background: rgba(0,0,0,.24); border-radius: 10px; padding: 5px 10px; max-width: 480px; }
    .hf-col { display: flex; flex-direction: column; align-items: center; gap: 2px; min-width: 86px; }
    .hf-col-label { font-size: 10px; opacity: .65; letter-spacing: 2px; }
    .hf-col-empty { font-size: 10px; opacity: .35; }
    .hf-chip { font-size: 11px; line-height: 1.5; background: rgba(0,0,0,.25); border-radius: 999px;
      padding: 1px 8px; white-space: nowrap; max-width: 110px; overflow: hidden; text-overflow: ellipsis; }
    .hf-yaku { margin-top: 4px; font-size: 12px; color: #f0d264; }
    .hanafuda { gap: 10px; }
    .game-info { flex: 1 1 auto; min-width: 0; }
    .game-name { font-size: 15px; font-weight: 800; letter-spacing: 1px; display: flex;
      align-items: baseline; gap: 7px; }
    .game-tag { font-size: 10px; font-weight: 700; letter-spacing: 2px; opacity: .55; }
    .game-tag.paused { color: #e8c96a; opacity: 1; }
    .game-desc { font-size: 12px; opacity: .8; line-height: 1.55; margin: 4px 0 8px; }
    .game-chips { font-size: 11px; font-weight: 600; color: #e8c96a; opacity: .95; margin: -4px 0 8px; }
    .game-card .btnrow { margin-top: 0; gap: 6px; }
    .game-card .btnrow button { padding: 5px 14px; font-size: 12px; flex: none; }
    .betbuild { display: flex; gap: 8px; align-items: center; margin-top: 10px; flex-wrap: wrap; }
    .betview { font-size: 14px; font-weight: 700; padding: 6px 14px; border-radius: 999px;
      background: rgba(0,0,0,.3); color: #f4efe2; }
    .betbuild .chip { cursor: pointer; }
    .chip { display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px;
      border-radius: 999px; font-size: 11px; font-weight: 800; color: #fff; text-shadow: 0 1px 2px rgba(0,0,0,.6);
      box-shadow: 0 3px 6px rgba(0,0,0,.45), inset 0 0 0 3px rgba(255,255,255,.4), inset 0 0 0 6px rgba(0,0,0,.16),
        inset 0 7px 10px rgba(255,255,255,.16); }
    .chipbox { text-align: center; font-size: 11px; }
    .chipbox-label { display: block; margin-bottom: 3px; opacity: .85; }
    .chip.chip-red { background: radial-gradient(circle at 35% 28%, #d66572, #a83546 72%); }
    .chip.chip-blue { background: radial-gradient(circle at 35% 28%, #5d92d4, #2c5490 72%); }
    .chip.chip-gold { background: radial-gradient(circle at 35% 28%, #edd28c, #b8902f 72%); }
    .chip.chip-green { background: radial-gradient(circle at 35% 28%, #4aab76, #226a40 72%); }
    .chip.chip-black { background: radial-gradient(circle at 35% 28%, #5c584e, #24221c 72%); }
    .chip.chip-dark { background: radial-gradient(circle at 35% 28%, #706851, #3d382b 72%); }
    /* 场中的筹码堆:按面额叠柱,上下重叠只露边,顶枚全显。 */
    .chipstack { display: flex; gap: 7px; align-items: flex-end; }
    .chipcol { display: flex; flex-direction: column-reverse; align-items: center; }
    .chipcol .chip { width: 34px; height: 34px; font-size: 10px; box-shadow: 0 1px 3px rgba(0,0,0,.5), inset 0 0 0 2px rgba(255,255,255,.3); }
    .chipcol .chip + .chip { margin-bottom: -26px; }
    .net-badge { display: inline-block; padding: 0 7px; border-radius: 999px; font-weight: 700; }
    .net-badge.up { color: #9fe6bd; background: rgba(60,140,90,.28); }
    .net-badge.down { color: #f0b9c4; background: rgba(160,60,80,.28); }
    .net-badge.flat { opacity: .6; }
    .netwrap { opacity: .7; }
    .info-pill { display: inline-block; background: rgba(0,0,0,.32); border: 1px solid rgba(244,239,226,.25);
      border-radius: 999px; padding: 1px 10px; font-size: 11px; margin: 0 3px 2px; }
    /* 牌桌动效:新牌入桌、翻牌、交换位置与配对反馈。 */
    @keyframes dealIn { from { opacity: 0; transform: translate3d(0,-22px,0) scale(.84) rotate(-4deg); } to { opacity: 1; transform: none; } }
    .pcard.deal-in { animation: dealIn .34s cubic-bezier(.2,.75,.25,1) both; }
    @keyframes flipIn { from { opacity: .55; transform: perspective(420px) rotateY(92deg) scale(.94); } to { opacity: 1; transform: perspective(420px) rotateY(0) scale(1); } }
    .pcard.flip-in { animation: flipIn .46s cubic-bezier(.2,.75,.25,1) both; backface-visibility: hidden; }
    @keyframes cardTravel { from { opacity: .65; transform: translate3d(var(--card-dx),var(--card-dy),0) rotate(var(--card-rot)) scale(.96); } to { opacity: 1; transform: translate3d(0,0,0) rotate(0) scale(1); } }
    .pcard.card-travel { animation: cardTravel .3s cubic-bezier(.2,.75,.25,1) both; }
    @keyframes pairMatch { 0%,100% { transform: scale(1); box-shadow: 0 2px 5px rgba(0,0,0,.45); } 45% { transform: translateY(-8px) scale(1.08); box-shadow: 0 0 0 3px rgba(240,212,122,.72), 0 8px 20px rgba(240,190,70,.42); } }
    .pcard.pair-match, .hcard.pair-match, .ib-card.pair-match { animation: pairMatch .55s ease-in-out both; }
    @keyframes cardPair { 0% { opacity: 0; transform: translateY(10px) scale(.82); } 60% { transform: translateY(-3px) scale(1.04); } 100% { opacity: 1; transform: none; } }
    .pair-pop { animation: cardPair .36s ease-out both; }
    .ib-card.deal-in { animation: dealIn .34s cubic-bezier(.2,.75,.25,1) both; }
    .ib-card.flip-in { animation: flipIn .46s cubic-bezier(.2,.75,.25,1) both; backface-visibility: hidden; }
    .hcard.deal-in { animation: dealIn .34s cubic-bezier(.2,.75,.25,1) both; }
    .hcard.flip-in { animation: flipIn .46s cubic-bezier(.2,.75,.25,1) both; backface-visibility: hidden; }
    .ib-card.card-travel { animation: cardTravel .3s cubic-bezier(.2,.75,.25,1) both; }
    @media (prefers-reduced-motion: reduce) { .pcard.deal-in, .pcard.flip-in, .pcard.card-travel, .pcard.pair-match, .hcard.deal-in, .hcard.flip-in, .hcard.card-travel, .hcard.pair-match, .ib-card.deal-in, .ib-card.flip-in, .ib-card.card-travel, .ib-card.pair-match, .pair-pop { animation: none !important; } }
    .history { margin-top: 12px; }
    .history-toggle { background: none; border: none; cursor: pointer; font-size: 13px; opacity: .75; padding: 2px 0; }
    .history-line { display: flex; gap: 8px; font-size: 12px; padding: 3px 0; flex-wrap: wrap; align-items: center; }
    .history-cards { letter-spacing: 1px; opacity: .85; }
    .hidden { display: none; }
    .casino-error { color: #c0506a; font-size: 12px; min-height: 15px; margin-top: 6px; }
    .casino-idle { opacity: .5; font-size: 12px; padding: 2px 0; }
    .betinput { width: 76px; text-align: center; background: rgba(0,0,0,.3); border: 1px solid rgba(244,239,226,.3);
      border-radius: 999px; color: #f4efe2; font-size: 14px; font-weight: 700; padding: 6px 4px; font-family: inherit; }
    .betinput:focus { outline: none; border-color: rgba(244,239,226,.65); }
    /* 窄面板(<430px):牌面收小、游戏卡改纵排、留白收紧。 */
    @media (max-width: 430px) {
      .casino-wrap { max-width: 100%; }
      .felt { padding: 10px 8px; border-width: 5px; }
      .lobby { padding: 12px 10px; }
      .lobby-hero img { height: 138px; }
      .game-card { flex-wrap: wrap; }
      .lobby-cards { width: auto; }
      .pcard { width: 44px; height: 62px; }
      .game-card .pcard { width: 26px; height: 37px; }
      .cards { min-height: 62px; }
      .pot-inner { padding: 8px 10px; }
      .btnrow button { padding: 9px 4px; }
      .betinput { width: 64px; }
    }
  `;
  root.append(style);

  const wrap = el('div', 'casino-wrap');
  root.append(wrap);
  const showSpectateStatus = (text: string): void => {
    const status = el('div', 'banner wait spectate-status');
    status.append(el('span', 'banner-text', text));
    wrap.append(status);
  };
  const showSpectateTurn = (owner: 'player' | 'ai' | null | undefined): void => {
    if (state.spectateResult) {
      const result = state.spectateResult;
      const banner = el('div', `banner ${result}`);
      banner.append(outcomePill(T, result), el('span', 'banner-text', T.online.settled));
      wrap.append(banner);
    } else if (!owner || state.awaitingDeal) showSpectateStatus(T.online.awaitingDeal);
    else showSpectateStatus(T.online.acting(owner === 'player' ? T.online.selfSide : oppLabel));
  };

  // ── 顶栏 ──
  const topbar = el('div', 'casino-topbar');
  const topbarLeft = el('div', 'topbar-left');
  // 对局进行中:左上角放返回键,弃掉当前局回大厅(未结算的手不涉及筹码变动)。
  // 观战是只读视角,不显示"返回"(退出走观战横幅的退出键),免得点了没反应。
  if (state.game !== null && !state.spectate) {
    const backBtn = el('button', 'rules-btn', T.backBtn);
    backBtn.type = 'button';
    backBtn.addEventListener('click', () => void send(ctx, T, 'leave'), { signal: ctx.signal });
    topbarLeft.append(backBtn);
  }
  topbarLeft.append(el('span', 'casino-title', T.title));
  topbar.append(topbarLeft);
  const softLabel = state.dealerHitsSoft17 ? T.soft17Hit : T.soft17Stand;
  const gameLabel = state.game === 'blackjack' ? (state.spectate
    ? (state.aiRole === 'dealer' ? T.online.peerIsBank : T.online.youAreBank)
    : (state.aiRole === 'dealer' ? T.roleText.aiDealer : T.roleText.meDealer))
    : state.game === 'oldmaid' ? T.gamePicker.oldmaidTitle
      : state.game === 'holdem' ? `${T.gamePicker.holdemTitle} · ${T.holdem.blindsLabel(state.blinds?.sb ?? 0, state.blinds?.bb ?? 0)}`
        : state.game === 'hanafuda' ? `${T.gamePicker.hanafudaTitle} · ${T.hanafuda.roundLabel(state.round ?? 0, state.roundsTotal ?? 3)}`
          : state.game === 'itemb' ? `${T.itembLobby.title} · ${T.itemb.round(state.round ?? 0)}`
            : T.roleText.noGame;
  topbar.append(el('span', 'casino-round', `${gameLabel}${state.game === 'holdem' || state.game === 'hanafuda' || state.game === 'itemb' ? '' : ` · ${softLabel}`}`));
  // 「规则说明」只在对局中提供——大厅还没有游戏,规则无从谈起,不占右上角。
  if (state.game !== null) {
    const rulesBtn = el('button', 'rules-btn', ui.rulesOpen ? T.rulesClose : T.rulesBtn);
    rulesBtn.type = 'button';
    rulesBtn.addEventListener('click', () => {
      ui.rulesOpen = !ui.rulesOpen;
      if (ui.rulesOpen) ui.yakuOpen = false;
      if (current) render(ctx, current);
    }, { signal: ctx.signal });
    topbar.append(rulesBtn);
    // 花札对局:规则旁加「役种表」——图文对照全部役种,方便不熟花札的玩家随时查阅。
    if (state.game === 'hanafuda') {
      const yakuBtn = el('button', 'rules-btn', ui.yakuOpen ? T.yakuClose : T.yakuBtn);
      yakuBtn.type = 'button';
      yakuBtn.addEventListener('click', () => {
        ui.yakuOpen = !ui.yakuOpen;
        if (ui.yakuOpen) ui.rulesOpen = false;
        if (current) render(ctx, current);
      }, { signal: ctx.signal });
      topbar.append(yakuBtn);
    }
  }
  wrap.append(topbar);

  if (state.spectate && state.game) {
    // 观战横幅是持久元素:每次 1s 重渲染后重新贴回同一节点(退出按钮常驻可点,不随牌桌重建)。
    if (!spectateBarEl) {
      const bar = el('div', 'spectate-bar');
      bar.append(el('span', 'spectate-title', T.online.spectateTitle + ' · ' + (state.game === 'blackjack' ? T.online.gameBlackjack : state.game === 'oldmaid' ? T.online.gameOldmaid : state.game === 'hanafuda' ? T.online.gameHanafuda : T.online.gameHoldem) + ' · ' + T.online.spectateReadOnly));
      const exit = el('button', 'online-stop', T.online.spectateExit);
      exit.type = 'button';
      exit.addEventListener('click', () => {
        ui.spectate = false;
        ui.lobbyMode = 'online'; // 退出观战回联机页(好友列表),不是本地牌桌
        lastSpectateJson = '';
        spectateBarEl?.remove();
        spectateBarEl = null;
        render(ctx, lastRealSnapshot ?? (current as Snapshot));
      });
      bar.append(exit);
      spectateBarEl = bar;
    }
    wrap.prepend(spectateBarEl);
  }
  // ── 空桌:主菜单(本地模式 / 联机模式) → 本地模式里是游戏大厅 ──
  // 进本地对局即重置回菜单;观战退出豁免(它要回联机页而不是被重置到菜单)。
  if (state.game !== null && !state.spectate && ui.lobbyMode !== 'online') ui.lobbyMode = 'menu';
  if (ui.lobbyMode !== 'online' && ui.onlineTimer !== null) { clearInterval(ui.onlineTimer); ui.onlineTimer = null; }
  if (state.game === null) {
    const felt = el('div', 'felt lobby');
    wrap.append(felt);

    if (ui.lobbyMode === 'menu') {
      // 主菜单:两张模式卡。
      const head = el('div', 'lobby-head');
      const suits = el('div', 'lobby-suits');
      for (const [i, suit] of (['♠', '♥', '♦', '♣'] as const).entries()) {
        suits.append(el('span', i % 2 === 0 ? 'ls-black' : 'ls-red', suit));
      }
      head.append(suits, el('div', 'lobby-title', T.title), el('div', 'lobby-sub', T.modeMenu.subtitle));
      const hero = el('div', 'lobby-hero');
      hero.append(decoImg(lobbyHeroUrl, 'lobby-hero-img'), head);
      felt.append(hero);
      const grid = el('div', 'mode-grid');
      const modes: Array<{ icon: string; title: string; tag: string; desc: string; btn: string; primary: boolean; go: 'local' | 'online' }> = [
        { icon: iconLocalUrl, title: T.modeMenu.localTitle, tag: T.modeMenu.localTag, desc: T.modeMenu.localDesc, btn: T.modeMenu.localBtn, primary: true, go: 'local' },
        { icon: iconOnlineUrl, title: T.modeMenu.onlineTitle, tag: T.modeMenu.onlineTag, desc: T.modeMenu.onlineDesc, btn: T.modeMenu.onlineBtn, primary: false, go: 'online' },
      ];
      for (const m of modes) {
        const card = el('div', 'game-card');
        const icon = el('div', 'mode-icon');
        icon.append(decoImg(m.icon, 'mode-icon-img'));
        card.append(icon);
        const info = el('div', 'game-info');
        info.append(el('div', 'game-name', `${m.title} `), el('span', 'game-tag', m.tag));
        info.append(el('div', 'game-desc', m.desc));
        const row = el('div', 'btnrow');
        const btn = el('button', m.primary ? 'primary' : undefined, m.btn);
        btn.type = 'button';
        btn.addEventListener('click', () => {
          ui.lobbyMode = m.go;
          if (current) render(ctx, current);
        }, { signal: ctx.signal });
        row.append(btn);
        info.append(row);
        card.append(info);
        grid.append(card);
      }
      felt.append(grid);
    } else if (ui.lobbyMode === 'online') {
      // 联机模式:左侧本地 AI 状态,右侧好友列表(在线亮/离线暗/对局黄点),+号邀约,1s 轮询。
      const head = el('div', 'lobby-head');
      head.append(el('div', 'lobby-title', T.modeMenu.onlineTitle), el('div', 'lobby-sub', T.modeMenu.onlineTag));
      felt.append(head);

      // 返回主菜单(模式选择)。
      const backRow = el('div', 'lobby-backrow');
      const back = el('button', 'rules-btn', T.modeMenu.backToMenu);
      back.type = 'button';
      back.addEventListener('click', () => {
        ui.lobbyMode = 'menu';
        if (current) render(ctx, current);
      }, { signal: ctx.signal });
      backRow.append(back);
      felt.append(backRow);

      // 两栏:左 = 本地 AI 状态;右 = 好友列表。
      const grid = el('div', 'online-grid');
      const statusCard = el('div', 'online-status');
      const friendsCard = el('div', 'online-friends');
      friendsCard.append(el('div', 'online-friends-title', T.online.friendsTitle));
      grid.append(statusCard, friendsCard);
      felt.append(grid);
      const onlineError = el('div', 'casino-error');
      onlineError.style.display = 'none';
      felt.append(onlineError);

      /** 拉取联机快照并就地更新两栏(不整页重渲染,避免打断弹窗)。 */
      let lastOnlineData: Record<string, any> | null = null;
      /** 邀约弹窗(事件委托复用;好友行与 + 按钮每秒重建,监听挂持久容器才不会偶发失效)。 */
      const openInviteOverlay = (nick: string, id: string): void => {
        const overlay = el('div', 'rules-overlay');
        const card = el('div', 'rules-card');
        card.append(el('h4', undefined, `${T.online.inviteTitle} · ${nick}`));
        const gRow = el('div', 'btnrow online-game-row');
        for (const [g, label] of [['blackjack', T.online.gameBlackjack], ['oldmaid', T.online.gameOldmaid], ['holdem', T.online.gameHoldem], ['hanafuda', T.online.gameHanafuda]] as const) {
          const gb = el('button', 'primary', label);
          gb.type = 'button';
          gb.addEventListener('click', async () => {
            overlay.remove();
            try { await ctx.invoke('action', [{ action: 'online-invite', target: id, game: g }]); } catch (err) { showError(ctx, err instanceof Error ? err.message : String(err)); }
            void refresh();
          });
          gRow.append(gb);
        }
        const cRow = el('div', 'btnrow');
        const cancel = el('button', undefined, T.gamePicker.resumeCancel);
        cancel.type = 'button';
        cancel.addEventListener('click', () => overlay.remove());
        cRow.append(cancel);
        card.append(gRow, cRow);
        overlay.append(card);
        wrap.append(overlay);
        bindEsc(() => overlay.remove());
      };
      statusCard.addEventListener('click', (e) => {
        // 状态卡内容每秒重建,但卡片元素持久:委托监听一次挂载,点击不再偶发失效。
        const hit = (e.target as Element | null)?.closest('.online-status-title');
        if (!hit || !lastOnlineData || lastOnlineData.status === 'idle') return; // 空闲时无局可观
        ui.spectate = !ui.spectate;
        lastSpectateJson = '';
        void refresh();
      });
      friendsCard.addEventListener('click', (e) => {
        const plus = (e.target as Element | null)?.closest('.friend-invite') as HTMLElement | null;
        if (!plus) return;
        openInviteOverlay(plus.dataset.nick ?? '', plus.dataset.id ?? '');
      });
      const refresh = async (): Promise<void> => {
        // "继续/重新开始"确认弹窗是模态决策框:存在时本轮跳过重建,否则 1s 轮询会把它冲掉。
        // (邀约弹窗的游戏按钮点击即自行关闭,不在此列;观战分支有自己的快照跳过逻辑。)
        if (wrap.querySelector('.rules-overlay .btnrow .primary')) {
          const txt = wrap.querySelector('.rules-overlay .btnrow .primary')?.textContent ?? '';
          if (txt === T.gamePicker.resumeContinue) return;
        }
        let data: Record<string, any>;
        try {
          data = await ctx.invoke<Record<string, any>>('online', []);
        } catch (err) {
          onlineError.textContent = err instanceof Error ? err.message : String(err);
          onlineError.style.display = 'block';
          return;
        }
        onlineError.style.display = 'none';
        lastOnlineData = data;
        onlineError.style.display = 'none';
        // 左:本地 AI 状态。
        statusCard.replaceChildren();
        const statusLabel = data.status === 'resting' ? T.online.statusResting
          : data.status === 'playing' ? T.online.statusPlaying : T.online.statusIdle;
        const statusCls = data.status === 'resting' ? 'online-badge-rest' : data.status === 'playing' ? 'online-badge-play' : 'online-badge-idle';
        const statusTitle = el('div', 'online-status-title' + (data.status !== 'idle' ? ' online-status-clickable' : ''), T.online.statusTitle);
        statusCard.append(statusTitle);
        statusCard.append(el('span', `online-badge ${statusCls}`, statusLabel));
        statusCard.append(el('div', 'online-status-line', `${T.online.selfId} ${data.myBotId ?? data.botId ?? T.online.unknown}`));
        if (data.status !== 'idle' && data.session) {
          const sess = data.session;
          const gameName = sess.game === 'blackjack' ? T.online.gameBlackjack : sess.game === 'oldmaid' ? T.online.gameOldmaid : sess.game === 'hanafuda' ? T.online.gameHanafuda : T.online.gameHoldem;
          statusCard.append(el('div', 'online-status-line', `${T.online.vsLabel} ${sess.peer} · ${gameName}`));
          statusCard.append(el('div', 'online-status-line', `${T.online.handsLabel} ${sess.hands} · ${T.online.chipsMe} ${sess.chipsMe ?? '?'} · ${T.online.chipsPeer} ${sess.chipsPeer ?? '?'}`));
          statusCard.append(el('div', 'online-status-line', sess.iAmBank ? T.online.youAreBank : T.online.peerIsBank));
          if (data.status === 'resting') statusCard.append(el('div', 'online-status-line', T.online.restHint));
          const stop = el('button', 'online-stop', T.online.stopBtn);
          stop.type = 'button';
          stop.addEventListener('click', async () => {
            try { await ctx.invoke('action', [{ action: 'online-stop' }]); } catch (err) { showError(ctx, err instanceof Error ? err.message : String(err)); }
            void refresh();
          }, { signal: ctx.signal });
          statusCard.append(stop);
        } else if (data.enabled === false) {
          statusCard.append(el('div', 'online-status-line', T.online.notEnabled));
        } else if (data.configured === false) {
          statusCard.append(el('div', 'online-status-line', T.online.notConfigured));
        } else if (data.clientReady === false) {
          statusCard.append(el('div', 'online-status-line', `${T.online.clientNotReady} ${data.lastError ?? ''}`));
        } else if (data.lastError) {
          statusCard.append(el('div', 'online-status-line', `${T.online.lastErr} ${data.lastError}`));
        } else {
          statusCard.append(el('div', 'online-status-line', T.online.idleHint));
        }
        // 右栏:观战模式显示牌局实况;否则好友列表(黄/绿/灰点,在线优先)。
        if (ui.spectate) {
          if (data.status === 'idle') {
            // AI 退出对局/会话结束:自动离开观战,回到联机页好友列表(与横幅退出同路径)。
            ui.spectate = false;
            ui.lobbyMode = 'online';
            lastSpectateJson = '';
            spectateBarEl?.remove();
            spectateBarEl = null;
            render(ctx, lastRealSnapshot ?? (current as Snapshot));
            return;
          }
          let spec: Record<string, any> | null;
          try { spec = await ctx.invoke<Record<string, any>>('spectate', []); } catch { spec = null; }
          // 退出竞态守卫:await 往返期间用户可能已点横幅「退出」(置 ui.spectate=false 并渲染回大厅)。
          // 此时必须丢弃本次观战渲染,否则会把大厅覆盖回牌桌,而横幅已被清无法再退,画面在两者间反复闪烁。
          if (!ui.spectate) return;
          if (!spec?.snapshot) return; // 拉取失败:保持当前牌桌,下一秒重试(避免与大厅渲染交替闪烁)
          const snapJson = JSON.stringify(spec.snapshot);
          if (snapJson === lastSpectateJson) return; // 快照无变化:不重渲染(退出按钮稳定可点)
          lastSpectateJson = snapJson;
          // 导入单机牌桌渲染器:远程同构快照整页渲染,1s 轮询持续刷新牌面。
          render(ctx, spec.snapshot as Snapshot);
          if (spectateBarEl) ctx.root.prepend(spectateBarEl); // 稳定横幅重新贴回
          return;
        }
        friendsCard.querySelectorAll('.friend-row, .lobby-empty').forEach((n) => n.remove());
        const friends = (data.friends ?? []) as Array<{ id: string; nickname: string; online: boolean; inGame: boolean }>;
        if (!friends.length) {
          friendsCard.append(el('div', 'lobby-empty', T.online.noFriends));
        }
        for (const f of friends) {
          const row = el('div', `friend-row ${f.inGame ? 'friend-ingame' : f.online ? 'friend-online' : 'friend-offline'}`);
          const dot = el('span', `dot ${f.inGame ? 'dot-ingame' : f.online ? 'dot-online' : 'dot-offline'}`);
          row.append(dot);
          row.append(el('span', 'friend-name', f.nickname));
          row.append(el('span', 'friend-id', f.id));
          const plus = el('button', 'friend-invite', '+');
          plus.type = 'button';
          plus.title = f.online ? T.online.inviteBtnTitle : T.online.inviteOfflineTitle;
          if (!f.online) plus.disabled = true; // 只有在线好友可邀约(离线置灰)
          plus.dataset.nick = f.nickname;
          plus.dataset.id = f.id;
          row.append(plus);
          friendsCard.append(row);
        }
      };
      void refresh();
      // 每秒刷新一次状态(轻拉缓存快照,减少后台消耗);离开联机页时清除。
      if (ui.onlineTimer !== null) clearInterval(ui.onlineTimer);
      ui.onlineTimer = window.setInterval(() => void refresh(), 1000);
      // 面板被卸载(signal abort)时轮询必须停:否则面板已销毁仍在后台每秒拉一次状态。
      ctx.signal.addEventListener('abort', () => {
        if (ui.onlineTimer !== null) { clearInterval(ui.onlineTimer); ui.onlineTimer = null; }
      }, { once: true });
    } else {
      // ── 本地模式:游戏大厅(可滚动列表 + 搜索;以后新玩法往列表里加卡即可) ──
      const head = el('div', 'lobby-head');
    const suits = el('div', 'lobby-suits');
    for (const [i, s] of (['♠', '♥', '♦', '♣'] as const).entries()) {
      suits.append(el('span', i % 2 === 0 ? 'ls-black' : 'ls-red', s));
    }
    head.append(suits, el('div', 'lobby-title', T.title), el('div', 'lobby-sub', T.gamePicker.title));
    const hero = el('div', 'lobby-hero');
    hero.append(decoImg(lobbyHeroUrl, 'lobby-hero-img'), head);
    felt.append(hero);

    // 返回主菜单(模式选择)。
    const backRow = el('div', 'lobby-backrow');
    const backToMenu = el('button', 'rules-btn', T.modeMenu.backToMenu);
    backToMenu.type = 'button';
    backToMenu.addEventListener('click', () => {
      ui.lobbyMode = 'menu';
      if (current) render(ctx, current);
    }, { signal: ctx.signal });
    backRow.append(backToMenu);
    felt.append(backRow);

    // 搜索框:按游戏名/别名/描述过滤;输入时直接显隐卡片,不整体重渲染(避免丢焦点)。
    const search = el('div', 'lobby-search');
    search.append(el('span', 'search-icon', '🔍'));
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.placeholder = T.gamePicker.searchPlaceholder;
    searchInput.value = ui.lobbyQuery;
    searchInput.addEventListener('input', () => {
      ui.lobbyQuery = searchInput.value;
      applyLobbyFilter();
    }, { signal: ctx.signal });
    search.append(searchInput);
    felt.append(search);

    const list = el('div', 'lobby-list');
    felt.append(list);
    const emptyHint = el('div', 'lobby-empty', T.gamePicker.noMatch);
    emptyHint.style.display = 'none';
    felt.append(emptyHint);

    /** 大厅卡登记表:el 卡片元素,kw 过滤关键词(小写)。 */
    const lobbyEntries: Array<{ el: HTMLElement; kw: string[] }> = [];
    const paused = state.pausedGames ?? [];

    /** 德州开局前问手数上限:留空 = 不限。确认后才真正开新局。 */
    function askHoldemLimit(): void {
      const overlay = el('div', 'rules-overlay');
      const card = el('div', 'rules-card');
      card.append(el('h4', undefined, `${T.gamePicker.holdemTitle} · ${T.gamePicker.holdemLimitTitle}`));
      card.append(el('p', undefined, T.gamePicker.holdemLimitText));
      const input = document.createElement('input');
      input.type = 'text';
      input.inputMode = 'numeric';
      input.className = 'betinput';
      input.placeholder = T.gamePicker.holdemLimitPlaceholder;
      const row = el('div', 'btnrow');
      const go = el('button', 'primary', T.gamePicker.holdemLimitStart);
      go.type = 'button';
      const cancel = el('button', undefined, T.gamePicker.resumeCancel);
      cancel.type = 'button';
      const close = (): void => { if (current) render(ctx, current); };
      const start = (): void => {
        const digits = input.value.replace(/\D+/g, '');
        void send(ctx, T, 'newgame', digits ? { game: 'holdem', handLimit: Number(digits) } : { game: 'holdem' });
      };
      go.addEventListener('click', start, { signal: ctx.signal });
      cancel.addEventListener('click', close, { signal: ctx.signal });
      input.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') start(); }, { signal: ctx.signal });
      row.append(go, cancel);
      card.append(input, row);
      overlay.append(card);
      wrap.append(overlay);
      bindEsc(close);
    }

    /** 打开某游戏:有挂起的未完对局时先弹「继续/重新开始」确认框,否则直接开局。 */
    function openGame(game: 'blackjack' | 'oldmaid' | 'holdem' | 'hanafuda' | 'itemb', dealer?: 'ai' | 'player' | 'random'): void {
      // 德州新开一场要先定手数上限(留空 = 不限)。
      const startNew = (): void => {
        if (game === 'holdem') { askHoldemLimit(); return; }
        void send(ctx, T, 'newgame', dealer ? { game, dealer } : { game });
      };
      if (!paused.includes(game)) {
        startNew();
        return;
      }
      const title = game === 'blackjack' ? T.gamePicker.blackjackTitle
        : game === 'oldmaid' ? T.gamePicker.oldmaidTitle
          : game === 'hanafuda' ? T.gamePicker.hanafudaTitle
            : game === 'itemb' ? T.itembLobby.title : T.gamePicker.holdemTitle;
      const overlay = el('div', 'rules-overlay');
      const card = el('div', 'rules-card');
      card.append(el('h4', undefined, `${title} · ${T.gamePicker.resumeTitle}`));
      card.append(el('p', undefined, T.gamePicker.resumeText));
      const row = el('div', 'btnrow');
      const cont = el('button', 'primary', T.gamePicker.resumeContinue);
      cont.type = 'button';
      cont.addEventListener('click', () => void send(ctx, T, 'resume', { game }), { signal: ctx.signal });
      const restart = el('button', undefined, T.gamePicker.resumeRestart);
      restart.type = 'button';
      restart.addEventListener('click', () => { overlay.remove(); startNew(); }, { signal: ctx.signal });
      const cancel = el('button', undefined, T.gamePicker.resumeCancel);
      cancel.type = 'button';
      cancel.addEventListener('click', () => { if (current) render(ctx, current); }, { signal: ctx.signal });
      const abandon = el('button', 'danger', T.gamePicker.resumeAbandon);
      abandon.type = 'button';
      abandon.addEventListener('click', () => void send(ctx, T, 'abandon', { game }), { signal: ctx.signal });
      row.append(cont, restart, abandon, cancel);
      card.append(row);
      overlay.append(card);
      wrap.append(overlay);
      bindEsc(() => { if (current) render(ctx, current); });
    }

    // 21 点卡:♠A + ♥K 明牌装饰(blackjack 本义就是黑桃 A + J)
    const bjCard = el('div', 'game-card');
    const bjRow = el('div', 'cards lobby-cards');
    bjRow.append(cardEl('♠A'), cardEl('♥K'));
    bjCard.append(bjRow);
    const bjInfo = el('div', 'game-info');
    const bjName = el('div', 'game-name');
    bjName.append(el('span', undefined, T.gamePicker.blackjackTitle), el('span', 'game-tag', T.gamePicker.blackjackTag));
    if (paused.includes('blackjack')) bjName.append(el('span', 'game-tag paused', T.gamePicker.pausedTag));
    bjInfo.append(bjName, el('div', 'game-desc', T.gamePicker.blackjackDesc));
    const bjChips = state.gameChips?.blackjack;
    if (bjChips) bjInfo.append(el('div', 'game-chips', T.gamePicker.chipsLine(bjChips.ai, bjChips.player)));
    const bjBtns = el('div', 'btnrow');
    const bjAI = el('button', 'primary', T.gamePicker.blackjackAI);
    bjAI.type = 'button';
    bjAI.addEventListener('click', () => openGame('blackjack', 'ai'), { signal: ctx.signal });
    const bjMe = el('button', undefined, T.gamePicker.blackjackMe);
    bjMe.type = 'button';
    bjMe.addEventListener('click', () => openGame('blackjack', 'player'), { signal: ctx.signal });
    const bjRandom = el('button', undefined, T.gamePicker.blackjackRandom);
    bjRandom.type = 'button';
    bjRandom.addEventListener('click', () => openGame('blackjack', 'random'), { signal: ctx.signal });
    bjBtns.append(bjAI, bjMe, bjRandom);
    bjInfo.append(bjBtns);
    bjCard.append(bjInfo);
    list.append(bjCard);
    lobbyEntries.push({ el: bjCard, kw: T.gamePicker.blackjackKw });

    // 抽鬼牌卡:三张背面牌,最后一张微斜——藏着鬼牌的悬念
    const omCard = el('div', 'game-card');
    const omRow = el('div', 'cards lobby-cards');
    const omBack1 = cardEl('', true);
    const omBack2 = cardEl('', true);
    const omBack3 = cardEl('', true);
    omBack3.classList.add('tilt');
    omRow.append(omBack1, omBack2, omBack3);
    omCard.append(omRow);
    const omInfo = el('div', 'game-info');
    const omName = el('div', 'game-name');
    omName.append(el('span', undefined, T.gamePicker.oldmaidTitle), el('span', 'game-tag', T.gamePicker.oldmaidTag));
    if (paused.includes('oldmaid')) omName.append(el('span', 'game-tag paused', T.gamePicker.pausedTag));
    omInfo.append(omName, el('div', 'game-desc', T.gamePicker.oldmaidDesc));
    const omBtns = el('div', 'btnrow');
    const omBtn = el('button', 'primary', T.gamePicker.oldmaidStart);
    omBtn.type = 'button';
    omBtn.addEventListener('click', () => openGame('oldmaid'), { signal: ctx.signal });
    omBtns.append(omBtn);
    omInfo.append(omBtns);
    omCard.append(omInfo);
    list.append(omCard);
    lobbyEntries.push({ el: omCard, kw: T.gamePicker.oldmaidKw });

    // 德州卡:两张背面底牌 + 三张公共牌的悬念
    const heCard = el('div', 'game-card');
    const heRow = el('div', 'cards lobby-cards');
    const heBack1 = cardEl('', true);
    const heBack2 = cardEl('', true);
    const heFlop = cardEl('♠K');
    heFlop.classList.add('tilt');
    heRow.append(heBack1, heBack2, heFlop);
    heCard.append(heRow);
    const heInfo = el('div', 'game-info');
    const heName = el('div', 'game-name');
    heName.append(el('span', undefined, T.gamePicker.holdemTitle), el('span', 'game-tag', T.gamePicker.holdemTag));
    if (paused.includes('holdem')) heName.append(el('span', 'game-tag paused', T.gamePicker.pausedTag));
    heInfo.append(heName, el('div', 'game-desc', T.gamePicker.holdemDesc));
    const heChips = state.gameChips?.holdem;
    if (heChips) heInfo.append(el('div', 'game-chips', T.gamePicker.chipsLine(heChips.ai, heChips.player)));
    const heBtns = el('div', 'btnrow');
    const heBtn = el('button', 'primary', T.gamePicker.holdemStart);
    heBtn.type = 'button';
    heBtn.addEventListener('click', () => openGame('holdem'), { signal: ctx.signal });
    heBtns.append(heBtn);
    heInfo.append(heBtns);
    heCard.append(heInfo);
    list.append(heCard);
    lobbyEntries.push({ el: heCard, kw: T.gamePicker.holdemKw });

    // 花札卡:三张 SVG 花札牌装饰(松鹤/樱幕/芒月——三张光牌点题)
    const hfCard = el('div', 'game-card');
    const hfRow = el('div', 'cards lobby-cards');
    for (const [r, s] of [[1, 0], [3, 0], [8, 0]] as Array<[number, number]>) {
      const mini = el('div', 'hcard mini');
      mini.innerHTML = hanafudaCardSvg(r, s);
      if (r === 8) mini.classList.add('tilt');
      hfRow.append(mini);
    }
    hfCard.append(hfRow);
    const hfInfo = el('div', 'game-info');
    const hfName = el('div', 'game-name');
    hfName.append(el('span', undefined, T.gamePicker.hanafudaTitle), el('span', 'game-tag', T.gamePicker.hanafudaTag));
    if (paused.includes('hanafuda')) hfName.append(el('span', 'game-tag paused', T.gamePicker.pausedTag));
    hfInfo.append(hfName, el('div', 'game-desc', T.gamePicker.hanafudaDesc));
    const hfChips = state.gameChips?.hanafuda;
    if (hfChips) hfInfo.append(el('div', 'game-chips', T.gamePicker.chipsLine(hfChips.ai, hfChips.player)));
    const hfBtns = el('div', 'btnrow');
    const hfBtn = el('button', 'primary', T.gamePicker.hanafudaStart);
    hfBtn.type = 'button';
    hfBtn.addEventListener('click', () => openGame('hanafuda'), { signal: ctx.signal });
    hfBtns.append(hfBtn);
    hfInfo.append(hfBtns);
    hfCard.append(hfInfo);
    list.append(hfCard);
    lobbyEntries.push({ el: hfCard, kw: T.gamePicker.hanafudaKw });

    // ── 21点道具版卡 ──
    const ibCard = el('div', 'game-card');
    const ibRow = el('div', 'cards lobby-cards');
    for (const t of ['🂡', '🃏', '🎩']) {
      const mini = el('div', 'ib-mini', t);
      ibRow.append(mini);
    }
    ibCard.append(ibRow);
    const ibInfo = el('div', 'game-info');
    const ibName = el('div', 'game-name');
    ibName.append(el('span', undefined, T.itembLobby.title), el('span', 'game-tag', T.itembLobby.tag));
    if (paused.includes('itemb')) ibName.append(el('span', 'game-tag paused', T.gamePicker.pausedTag));
    ibInfo.append(ibName, el('div', 'game-desc', T.itembLobby.desc));
    const ibChips = state.gameChips?.itemb;
    if (ibChips) ibInfo.append(el('div', 'game-chips', T.gamePicker.chipsLine(ibChips.ai, ibChips.player)));
    const ibBtns = el('div', 'btnrow');
    const ibBtn = el('button', 'primary', T.itembLobby.start);
    ibBtn.type = 'button';
    ibBtn.addEventListener('click', () => openGame('itemb'), { signal: ctx.signal });
    ibBtns.append(ibBtn);
    ibInfo.append(ibBtns);
    ibCard.append(ibInfo);
    list.append(ibCard);
    lobbyEntries.push({ el: ibCard, kw: T.itembLobby.kw.split(/s+/) });

    /** 按当前搜索词显隐卡片;全部被滤掉时给一条空提示。 */
    function applyLobbyFilter(): void {
      const q = ui.lobbyQuery.trim().toLowerCase();
      let visible = 0;
      for (const entry of lobbyEntries) {
        const hit = q === '' || entry.kw.some((k) => k.includes(q));
        entry.el.style.display = hit ? '' : 'none';
        if (hit) visible++;
      }
      emptyHint.style.display = visible === 0 ? '' : 'none';
    }
    applyLobbyFilter();
    } // else:本地模式大厅结束
  }

  // ── 21 点桌面 ──
  if (state.game === 'blackjack') {
    const felt = el('div', 'felt');
    wrap.append(felt);
    const bj = {
      phase: state.phase ?? 'betting',
      round: state.round ?? 0,
      aiRole: state.aiRole ?? 'dealer',
      bet: state.bet ?? 0,
      insurance: state.insurance ?? 0,
      holeRevealed: state.holeRevealed ?? false,
      dealerActing: state.dealerActing ?? false,
      hands: state.hands ?? [],
      activeHand: state.activeHand ?? 0,
      dealerCards: state.dealerCards ?? [],
      dealerVisibleTotal: state.dealerVisibleTotal ?? null,
      dealerTotal: state.dealerTotal ?? null,
      holeCount: state.holeCount ?? 0,
      minBet: state.minBet,
      maxBet: state.maxBet,
      playerChips: state.player.chips,
      aiChips: state.ai.chips,
    };
    const dealerIsAi = bj.aiRole !== 'player';
    const dealerSeatView = bj.aiRole === 'player' ? state.player : state.ai;
    const playerSeatView = bj.aiRole === 'player' ? state.ai : state.player;
    // 庄家暗牌翻开的那一帧:新亮的牌用翻牌动效,其余新牌用发牌动效。
    const holeJustRevealed = bj.holeRevealed && !prevHoleRevealedBJ;
    prevHoleRevealedBJ = bj.holeRevealed;

    const dealerSeat = el('div', 'seat');
    const dealerHead = el('div', 'seat-head');
    dealerHead.append(el('span', undefined, dealerIsAi ? oppLabel : T.me));
    dealerHead.append(el('span', 'seat-role', T.roleDealer));
    dealerSeat.append(dealerHead);
    const dealerCards = el('div', 'cards');
    if (bj.phase !== 'betting' || bj.dealerCards.length === 0) {
      if (bj.dealerCards.length === 0) dealerCards.append(cardEl('', true));
    }
    for (const [i, text] of bj.dealerCards.entries()) {
      const key = `bj-r${bj.round}-d${i}-${text}`;
      const dealt = cardEl(text, false, { key, kind: holeJustRevealed ? 'flip' : 'deal' });
      dealt.dataset.motionKey = key;
      dealerCards.append(dealt);
    }
    for (let i = 0; i < bj.holeCount; i++) {
      const key = `bj-r${bj.round}-dh${i}`;
      dealerCards.append(cardEl('', true, { key, kind: 'deal' }));
    }
    dealerSeat.append(dealerCards);
    if (bj.holeRevealed && bj.dealerTotal !== null) {
      dealerSeat.append(el('div', 'total-pill', `${T.roleDealer} ${bj.dealerTotal}`));
    } else if (bj.dealerVisibleTotal !== null) {
      dealerSeat.append(el('div', 'total-pill', `${T.dealerUpTotal(bj.dealerVisibleTotal)}${bj.holeCount > 0 ? T.withHole : ''}`));
    }
    const dealerFoot = el('div', 'seat-head');
    dealerFoot.append(chipsEl(T.bank, dealerSeatView.chips, dealerIsAi ? 'blue' : 'gold'));
    if (!state.spectate) dealerFoot.append(statsEl(T, dealerSeatView));
    dealerSeat.append(dealerFoot);
    felt.append(dealerSeat);

    const pot = el('div', 'pot');
    const potInner = el('div', 'pot-inner');
    potInner.append(el('div', undefined, T.potBet + (bj.insurance > 0 ? T.potWithInsurance(bj.insurance) : '')));
    const potNumRow = el('span', undefined);
    potNumRow.append(el('span', 'pot-num', String(bj.bet)));
    if (bj.bet > 0) potNumRow.append(chipStackEl(bj.bet));
    potInner.append(potNumRow);
    pot.append(potInner);
    felt.append(pot);

    const playerSeat = el('div', 'seat');
    const playerHead = el('div', 'seat-head');
    playerHead.append(el('span', undefined, dealerIsAi ? T.me : oppLabel));
    playerHead.append(el('span', 'seat-role', T.rolePlayer));
    playerSeat.append(playerHead);
    const playerCards = el('div', 'cards');
    if (bj.hands.length === 0) playerCards.append(cardEl('', true));
    for (const [h, hand] of bj.hands.entries()) {
      for (const [i, text] of hand.cards.entries()) {
        const key = `bj-r${bj.round}-p${h}-${i}-${text}`;
        const dealt = cardEl(text, false, { key, kind: 'deal' });
        dealt.dataset.motionKey = key;
        playerCards.append(dealt);
      }
    }
    playerSeat.append(playerCards);
    const totals = bj.hands.map((hand) => hand.total).filter((n) => n !== null);
    if (totals.length) {
      playerSeat.append(el('div', 'total-pill', `${T.rolePlayer} ${totals.join(' / ')} 点`));
    }
    const playerFoot = el('div', 'seat-head');
    playerFoot.append(chipsEl(T.chips, playerSeatView.chips, dealerIsAi ? 'gold' : 'blue'));
    if (!state.spectate) playerFoot.append(statsEl(T, playerSeatView));
    playerSeat.append(playerFoot);
    felt.append(playerSeat);

    const bannerBox = el('div');
    wrap.append(bannerBox);
    const banner = bjResultBanner(T, state);
    if (banner) bannerBox.append(banner);

    const waitingAi = !state.spectate &&
      (bj.phase === 'betting' || bj.phase === 'insurance') && bj.aiRole === 'player';
    if (waitingAi) {
      const wait = el('div', 'banner wait');
      wait.append(el('span', 'banner-text', bj.phase === 'betting' ? T.waitingBet : T.waitingInsurance));
      const nudge = el('button', undefined, T.nudge);
      nudge.type = 'button';
      nudge.addEventListener('click', () => void send(ctx, T, 'nudge'), { signal: ctx.signal });
      wait.append(nudge);
      bannerBox.append(wait);
    }

    const playerIsIdler = bj.aiRole === 'dealer';
    if (state.spectate) {
      if (state.awaitingDeal) showSpectateStatus(T.online.awaitingDeal);
      else if (bj.phase === 'betting') showSpectateStatus(T.online.phaseAwaitBet);
      else if (bj.phase === 'playerActing') showSpectateTurn(bj.dealerActing !== dealerIsAi ? 'player' : 'ai');
    } else if (bj.phase === 'betting' && playerIsIdler) {
      const cap = Math.min(bj.maxBet, state.player.chips, state.ai.chips);
      ui.bet = Math.min(ui.bet, cap);
      const build = el('div', 'betbuild');
      // 押注额:筹码按钮累加(保留)或数字输入(整数,精度 1);筹码堆按最少枚组合实时摆在旁边。
      const input = document.createElement('input');
      input.type = 'text';
      input.inputMode = 'numeric';
      input.className = 'betinput';
      input.value = String(ui.bet);
      input.placeholder = '0';
      const stackBox = el('div', 'chipstack-slot');
      const clear = el('button', undefined, T.clear);
      clear.type = 'button';
      const go = el('button', 'primary', T.goBet(cap));
      go.type = 'button';
      const sync = (fromTyping = false): void => {
        if (!fromTyping) input.value = String(ui.bet);
        stackBox.replaceChildren(chipStackEl(ui.bet));
        clear.disabled = ui.bet === 0;
        go.disabled = ui.bet < bj.minBet || ui.bet > cap;
      };
      input.addEventListener('input', () => {
        // 只留数字,精度 1 不许小数;上限在失焦/提交时钳,输入中只放宽到 cap。
        const digits = input.value.replace(/\D+/g, '').slice(0, 6);
        if (digits !== input.value) input.value = digits;
        ui.bet = digits === '' ? 0 : Math.min(parseInt(digits, 10) || 0, cap);
        sync(true);
      }, { signal: ctx.signal });
      input.addEventListener('blur', () => {
        ui.bet = Math.min(ui.bet, cap);
        sync();
      }, { signal: ctx.signal });
      const add = (n: number): void => {
        ui.bet = Math.min(cap, ui.bet + n);
        sync();
      };
      for (const [label, n, tone] of [[T.chip10, 10, 'red'], [T.chip50, 50, 'green'], [T.chip100, 100, 'black']] as const) {
        const chip = el('div', `chip chip-${tone}`, label);
        chip.addEventListener('click', () => add(n), { signal: ctx.signal });
        build.append(chip);
      }
      const allin = el('div', 'chip chip-gold', T.allin);
      allin.addEventListener('click', () => {
        ui.bet = cap;
        sync();
      }, { signal: ctx.signal });
      build.append(allin, el('span', 'casino-idle', T.betWord), input, stackBox);
      wrap.append(build);
      const row = el('div', 'btnrow');
      clear.addEventListener('click', () => {
        ui.bet = 0;
        sync();
      }, { signal: ctx.signal });
      go.addEventListener('click', () => void send(ctx, T, 'bet', { amount: ui.bet }), { signal: ctx.signal });
      row.append(clear, go);
      wrap.append(row);
    } else if (bj.phase === 'betting') {
      const banner2 = el('div', 'banner wait');
      banner2.append(el('span', 'banner-text', T.waitingBet));
      wrap.append(banner2);
    } else if (bj.phase === 'insurance' && playerIsIdler) {
      const maxIns = Math.floor(bj.bet / 2);
      const banner2 = el('div', 'banner wait');
      banner2.append(el('span', 'banner-text', T.insuranceAsk(maxIns)));
      wrap.append(banner2);
      const row = el('div', 'btnrow');
      const decline = el('button', undefined, T.insuranceDecline);
      decline.type = 'button';
      decline.addEventListener('click', () => void send(ctx, T, 'insurance', { amount: 0 }), { signal: ctx.signal });
      const buy = el('button', 'primary', T.insuranceBuy(maxIns));
      buy.type = 'button';
      buy.disabled = maxIns <= 0;
      buy.addEventListener('click', () => void send(ctx, T, 'insurance', { amount: maxIns }), { signal: ctx.signal });
      row.append(decline, buy);
      wrap.append(row);
    } else if (bj.phase === 'insurance') {
      const banner2 = el('div', 'banner wait');
      banner2.append(el('span', 'banner-text', T.waitingInsurance));
      wrap.append(banner2);
    } else if (bj.phase === 'playerActing' && playerIsIdler && !bj.dealerActing) {
      const active = bj.hands[bj.activeHand];
      const singleFresh = bj.hands.length === 1 && (active?.cards.length ?? 0) === 2;
      const canSplit = singleFresh
        && active!.cards.length === 2
        && active!.cards[0]!.slice(1) === active!.cards[1]!.slice(1);
      const row = el('div', 'btnrow');
      const hit = el('button', 'primary', T.hit);
      hit.type = 'button';
      const stand = el('button', undefined, T.stand);
      stand.type = 'button';
      const dbl = el('button', undefined, T.double);
      dbl.type = 'button';
      dbl.disabled = (active?.cards.length ?? 0) !== 2;
      const split = el('button', undefined, T.splitBtn);
      split.type = 'button';
      split.disabled = !canSplit;
      const surrender = el('button', 'danger', T.surrenderBtn);
      surrender.type = 'button';
      surrender.disabled = !singleFresh;
      hit.addEventListener('click', () => void send(ctx, T, 'hit'), { signal: ctx.signal });
      stand.addEventListener('click', () => void send(ctx, T, 'stand'), { signal: ctx.signal });
      dbl.addEventListener('click', () => void send(ctx, T, 'double'), { signal: ctx.signal });
      split.addEventListener('click', () => void send(ctx, T, 'split'), { signal: ctx.signal });
      surrender.addEventListener('click', () => void send(ctx, T, 'surrender'), { signal: ctx.signal });
      row.append(hit, stand, dbl, split, surrender);
      wrap.append(row);
    } else if (bj.phase === 'playerActing' && bj.dealerActing) {
      const banner2 = el('div', 'banner wait');
      banner2.append(el('span', 'banner-text', dealerIsAi ? T.dealerPlayingAI : T.dealerPlayingMe));
      wrap.append(banner2);
    } else if (bj.phase === 'playerActing') {
      const banner2 = el('div', 'banner wait');
      banner2.append(el('span', 'banner-text', T.waitingPlay));
      wrap.append(banner2);
    }
  }

  // ── 德州扑克桌面 ──
  if (state.game === 'holdem') {
    const he = {
      phase: (state.phase as string) ?? 'idle',
      round: state.round ?? 0,
      button: state.button ?? 'player',
      toAct: state.toAct,
      winner: state.winner,
      revealHole: state.revealHole ?? false,
      byFold: state.byFold ?? false,
      blinds: state.blinds ?? { sb: 5, bb: 10 },
      streetCap: state.streetCap ?? state.maxBet,
      currentBet: state.currentBet ?? 0,
      minRaise: state.minRaise ?? 10,
      pot: state.pot ?? 0,
      community: state.community ?? [],
      playerCards: state.playerCards ?? [],
      aiCards: state.aiCards ?? null,
      aiHoleCount: state.aiHoleCount ?? 0,
      aiCommitted: state.aiCommitted ?? 0,
      playerCommitted: state.playerCommitted ?? 0,
      playerStreet: state.playerStreet ?? 0,
      aiStreet: state.aiStreet ?? 0,
      potUncalled: state.potUncalled ?? 0,
      handLimit: state.handLimit ?? null,
      matchOver: state.matchOver ?? false,
      aiFolded: state.aiFolded ?? false,
      aiAllIn: state.aiAllIn ?? false,
      playerAllIn: state.playerAllIn ?? false,
      lastHoldem: state.lastHoldem ?? null,
      holdemHistory: state.holdemHistory ?? [],
    };
    const phaseName = T.holdem.phaseName[he.phase as keyof typeof T.holdem.phaseName] ?? he.phase;
    const felt = el('div', 'felt');
    wrap.append(felt);

    // 对方席(上):庄位标识;摊牌亮底牌,其余背面
    const aiSeat = el('div', 'seat');
    const aiHead = el('div', 'seat-head');
    aiHead.append(el('span', undefined, oppLabel));
    if (he.button === 'ai' && he.round > 0) aiHead.append(el('span', 'seat-role', T.holdem.buttonBadge));
    if (he.aiFolded) aiHead.append(el('span', 'seat-role', T.holdem.aiFolded));
    aiSeat.append(aiHead);
    const aiCardsRow = el('div', 'cards');
    if (he.revealHole && he.aiCards && he.aiCards.length) {
      he.aiCards.forEach((text, i) => {
        const key = `he-r${he.round}-ai${i}-${text}`;
        const shown = cardEl(text, false, { key, kind: 'move' });
        shown.dataset.motionKey = key;
        if (!oldCardRects.has(`he-r${he.round}-ai-h${i}`)) shown.classList.add('flip-in');
        aiCardsRow.append(shown);
      });
    } else {
      const n = Math.max(he.aiHoleCount, he.round > 0 ? 2 : 0);
      for (let i = 0; i < n; i++) aiCardsRow.append(cardEl('', true, { key: `he-r${he.round}-ai-h${i}`, kind: 'deal' }));
    }
    aiSeat.append(aiCardsRow);
    aiSeat.append(el('div', 'total-pill', he.revealHole && he.aiCards?.length ? T.holdem.aiHoleShown(he.aiCards.join(' ')) : T.holdem.aiHoleHidden(Math.max(he.aiHoleCount, he.round > 0 ? 2 : 0))));
    const aiFoot = el('div', 'seat-head');
    aiFoot.append(chipsEl(T.chips, state.ai.chips, 'blue'));
    if (!state.spectate) aiFoot.append(statsEl(T, state.ai));
    aiSeat.append(aiFoot);
    felt.append(aiSeat);

    // 中间:公共牌 + 底池
    const pot = el('div', 'pot');
    const potInner = el('div', 'pot-inner');
    // 常驻参数徽章:盲注/封顶一目了然,不用回忆规则。
    const badgeRow = el('div', undefined);
    badgeRow.append(
      el('span', 'info-pill', T.holdem.blindsLabel(he.blinds.sb, he.blinds.bb)),
      el('span', 'info-pill', T.holdem.capIs(he.streetCap)),
    );
    if (he.handLimit) badgeRow.append(el('span', 'info-pill', T.holdem.handLimitIs(he.handLimit)));
    potInner.append(badgeRow);
    const potNumRow = el('div', undefined, `${T.holdem.potLabel} `);
    potNumRow.append(el('span', 'pot-num', String(he.pot)));
    if (he.pot > 0) potNumRow.append(chipStackEl(he.pot));
    if (he.potUncalled > 0) potNumRow.append(el('span', 'info-pill', T.holdem.uncalledNote(he.potUncalled)));
    potInner.append(potNumRow);
    if (he.round > 0) potInner.append(el('div', undefined, T.holdem.roundLabel(he.round, phaseName)));
    const communityRow = el('div', 'cards');
    if (he.community.length) {
      he.community.forEach((text, i) => {
        const shown = cardEl(text, false, { key: `he-c${he.round}-${i}-${text}`, kind: 'move' });
        if (!oldCardRects.has(`he-c${he.round}-${i}-${text}`)) shown.classList.add('flip-in');
        communityRow.append(shown);
      });
    } else {
      for (let i = 0; i < 5; i++) communityRow.append(cardEl('', true));
    }
    potInner.append(communityRow);
    pot.append(potInner);
    felt.append(pot);

    // 你的席(下,明牌)
    const playerSeat = el('div', 'seat');
    const playerHead = el('div', 'seat-head');
    playerHead.append(el('span', undefined, T.me));
    if (he.button === 'player' && he.round > 0) playerHead.append(el('span', 'seat-role', T.holdem.buttonBadge));
    playerSeat.append(playerHead);
    const playerCardsRow = el('div', 'cards');
    if (he.playerCards.length) {
      he.playerCards.forEach((text, i) => {
        const key = `he-r${he.round}-p${i}-${text}`;
        const dealt = cardEl(text, false, { key, kind: 'move' });
        dealt.dataset.motionKey = key;
        if (!oldCardRects.has(key)) dealt.classList.add('deal-in');
        playerCardsRow.append(dealt);
      });
    } else {
      playerCardsRow.append(cardEl('', true));
    }
    playerSeat.append(playerCardsRow);
    playerSeat.append(el('div', 'total-pill', `本手投入 ${he.playerCommitted} · ${T.holdem.streetLabel} ${he.playerStreet} / 底池 ${he.pot}`));
    const playerFoot = el('div', 'seat-head');
    playerFoot.append(chipsEl(T.chips, state.player.chips, 'gold'));
    if (!state.spectate) playerFoot.append(statsEl(T, state.player));
    playerSeat.append(playerFoot);
    felt.append(playerSeat);

    // 只从已公开的九张牌中选牌。公共牌可同时属于双方的最佳组合。
    if (he.winner && he.revealHole && !he.byFold && he.aiCards?.length === 2 && he.playerCards.length === 2 && he.community.length === 5) {
      const deck = new Map(freshDeck().map(card => [formatCard(card), card] as const));
      const visible = [...he.community, ...he.playerCards, ...he.aiCards].map(text => deck.get(text) ?? deck.get(text.slice(-1) + text.slice(0, -1)));
      if (visible.every(card => card !== undefined) && new Set(visible).size === 9) {
        const summary = el('div', 'table-notes he-best');
        summary.append(el('strong', undefined, T.assist.best));
        for (const [start, row, label, css] of [[5, playerCardsRow, T.me, 'best-self'], [7, aiCardsRow, oppLabel, 'best-peer']] as const) {
          const pool = [...visible.slice(0, 5), ...visible.slice(start, start + 2)];
          const { five, rank } = bestPokerHand(pool);
          const nodes = [...Array.from(communityRow.children), ...Array.from(row.children)];
          pool.forEach((card, i) => { if (five.includes(card)) nodes[i]?.classList.add(css); });
          const made = T.pokerMade(rank.cat, rank.keys.map(n => ['J','Q','K','A'][n - 11] ?? String(n)));
          summary.append(el('div', css, `${label} · ${made}　${five.map(formatCard).join(' ')}`));
        }
        wrap.append(summary);
      }
    }

    // ── 横幅与操作 ──
    const bannerBox = el('div');
    wrap.append(bannerBox);
    const last = he.lastHoldem;
    if (he.winner && last) {
      const playerDelta = -last.delta;
      const winner = he.winner === 'split' ? 'split' : he.winner === 'ai' ? 'ai' : 'player';
      const banner = el('div', `banner ${playerDelta > 0 ? 'win' : playerDelta < 0 ? 'lose' : 'push'}`);
      const pill = outcomePill(T, playerDelta > 0 ? 'win' : playerDelta < 0 ? 'lose' : 'push');
      const madeText = last.by === 'showdown' ? T.holdem.madeLine(last.aiMade ?? '', last.playerMade ?? '') : T.holdem.foldLine;
      banner.append(pill, el('span', 'banner-text', `${T.holdem.winnerBanner(winner, last.pot)} · ${madeText}`),
        el('span', `delta ${playerDelta >= 0 ? 'up' : 'down'}`, `${playerDelta >= 0 ? '+' : ''}${playerDelta}`));
      bannerBox.append(banner);
    }

    const myTurn = he.toAct === 'player' && !he.winner && he.phase !== 'runout' && he.phase !== 'idle';
    if (state.spectate) {
      if (!he.winner || !last) showSpectateTurn(he.toAct);
    } else if (he.matchOver) {
      // 打满手数上限:本场结束,给出总结果,不再发下一手。
      const mine = state.player.chips;
      const theirs = state.ai.chips;
      const banner = el('div', `banner ${mine > theirs ? 'win' : mine < theirs ? 'lose' : 'push'}`);
      banner.append(outcomePill(T, mine > theirs ? 'win' : mine < theirs ? 'lose' : 'push'),
        el('span', 'banner-text', T.holdem.matchOverBanner(he.round, mine, theirs)));
      bannerBox.append(banner);
    } else if (he.phase === 'idle' && !state.spectate) {
      if (!he.winner && he.round === 0) {
        const wait = el('div', 'banner wait');
        wait.append(el('span', 'banner-text', T.holdem.dealFirst));
        bannerBox.append(wait);
      }
      const row = el('div', 'btnrow');
      const deal = el('button', 'primary', T.holdem.dealBtn);
      deal.type = 'button';
      deal.addEventListener('click', () => void send(ctx, T, 'deal'), { signal: ctx.signal });
      row.append(deal);
      wrap.append(row);
    } else if (myTurn) {
      const myAvail = Math.max(0, state.player.chips - he.playerCommitted);
      const range = holdemBettingRange({
        currentBet: he.currentBet,
        street: he.playerStreet,
        available: myAvail,
        bigBlind: he.blinds.bb,
        minRaise: he.minRaise,
        streetCap: he.streetCap,
        opponentAllIn: he.aiAllIn,
      });
      const { toCall, minTo, allInTarget: allinTarget, maxTo } = range;
      const isBet = range.wager === 'bet';
      const canFullRaise = range.canBet || range.canRaise;
      const allinOnly = range.shortAllIn;
      const row = el('div', 'btnrow');
      const foldBtn = el('button', 'danger', T.holdem.fold);
      foldBtn.type = 'button';
      foldBtn.addEventListener('click', () => void send(ctx, T, 'fold'), { signal: ctx.signal });
      row.append(foldBtn);
      const check = el('button', 'primary', T.holdem.check);
      check.type = 'button';
      check.disabled = !range.canCheck;
      if (check.disabled) check.title = T.holdem.cannotCheckHint;
      check.addEventListener('click', () => void send(ctx, T, 'check'), { signal: ctx.signal });
      row.append(check);
      if (range.canCall) {
        const call = el('button', 'primary', T.holdem.call(range.callPay) + (range.callAllIn ? ` · ${T.holdem.allin}` : ''));
        call.type = 'button';
        call.addEventListener('click', () => void send(ctx, T, 'call'), { signal: ctx.signal });
        row.append(call);
      }
      wrap.append(row);
      // 下注/加注构建器:筹码累加或数字输入,目标额 = 本街投入到的总额;allinOnly 时锁定为全押额。
      if (allinOnly) {
        const shove = el('button', 'primary', T.holdem.allinOnlyHint(allinTarget));
        shove.type = 'button';
        shove.addEventListener('click', () => void send(ctx, T, isBet ? 'bet' : 'raise', { amount: allinTarget }), { signal: ctx.signal });
        row.append(shove);
      } else if (!canFullRaise) {
        const hint = range.closed === 'opponent' ? T.holdem.facingAllInHint
          : range.closed === 'stack' ? T.holdem.stackClosedHint
          : range.closed === 'cap' ? T.holdem.atCapHint : T.holdem.capClosedHint;
        wrap.append(el('div', 'casino-idle', hint));
      }
      if (canFullRaise) {
        ui.bet = Math.min(Math.max(ui.bet, minTo), maxTo);
        const build = el('div', 'betbuild');
        const wordLabel = el('span', 'casino-idle', isBet ? T.holdem.betWord : T.holdem.raiseWord);
        const input = document.createElement('input');
        input.type = 'text';
        input.inputMode = 'numeric';
        input.className = 'betinput';
        input.value = String(ui.bet);
        input.placeholder = '0';
        const stackBox = el('div', 'chipstack-slot');
        const clear = el('button', undefined, T.clear);
        clear.type = 'button';
        const go = el('button', 'primary', isBet ? T.holdem.bet : T.holdem.raiseTo(ui.bet));
        go.type = 'button';
        const bounds = T.holdem.amountRange(minTo, maxTo);
        const sync = (fromTyping = false): void => {
          if (!fromTyping) input.value = String(ui.bet);
          const valid = Number.isSafeInteger(ui.bet) && ui.bet >= minTo && ui.bet <= maxTo;
          input.setCustomValidity(valid ? '' : bounds);
          input.setAttribute('aria-invalid', String(!valid));
          stackBox.replaceChildren(chipStackEl(valid ? ui.bet : 0));
          clear.disabled = valid && ui.bet === minTo;
          go.disabled = !valid;
          go.textContent = !valid ? bounds : isBet ? T.holdem.bet : T.holdem.raiseTo(ui.bet);
        };
        input.addEventListener('input', () => {
          // 不改写粘贴内容或在失焦时自动改价；只有明确选筹码/预设才替换输入。
          const amount = /^\d+$/.test(input.value) ? Number(input.value) : NaN;
          ui.bet = Number.isSafeInteger(amount) && amount <= maxTo ? amount : 0;
          sync(true);
        }, { signal: ctx.signal });
        const add = (n: number): void => {
          ui.bet = Math.min(maxTo, ui.bet + n);
          sync();
        };
        for (const [label, n, tone] of [[T.chip10, 10, 'red'], [T.chip50, 50, 'green'], [T.chip100, 100, 'black']] as const) {
          const chip = el('div', `chip chip-${tone}`, label);
          chip.addEventListener('click', () => add(n), { signal: ctx.signal });
          build.append(chip);
        }
        const allin = el('div', 'chip chip-gold', maxTo === allinTarget ? T.holdem.allin : T.holdem.maxTarget);
        allin.title = maxTo === allinTarget ? T.holdem.allin : T.holdem.maxTarget === '最高' ? '最高合法金额' : 'Highest legal amount';
        allin.setAttribute('aria-label', allin.title);
        allin.addEventListener('click', () => {
          ui.bet = maxTo;
          sync();
        }, { signal: ctx.signal });
        // 底池只含已匹配投入。先补齐未跟部分，再按跟注后的底池计算加注增量。
        const afterCall = he.pot + he.potUncalled + toCall;
        const presets = el('div', 'btnrow he-presets');
        for (const [label, fraction] of [[T.assist.half, 0.5], [T.assist.full, 1]] as const) {
          const target = he.currentBet + Math.round(afterCall * fraction);
          if (target < minTo || target > maxTo) continue;
          const pick = el('button', undefined, `${label} · ${target}`);
          pick.type = 'button';
          pick.addEventListener('click', () => { ui.bet = target; sync(); });
          presets.append(pick);
        }
        if (presets.childElementCount) wrap.append(presets);
        build.append(allin, wordLabel, input, stackBox, el('span', 'casino-idle', canFullRaise ? T.holdem.minRaiseIs(minTo) : T.holdem.allinOnlyHint(maxTo)));
        wrap.append(build);
        clear.addEventListener('click', () => {
          ui.bet = minTo;
          sync();
        }, { signal: ctx.signal });
        go.addEventListener('click', () => void send(ctx, T, isBet ? 'bet' : 'raise', { amount: ui.bet }), { signal: ctx.signal });
        const row2 = el('div', 'btnrow');
        row2.append(clear, go);
        wrap.append(row2);
      }
    } else if (he.phase === 'runout') {
      const wait = el('div', 'banner wait');
      wait.append(el('span', 'banner-text', T.holdem.dealing));
      bannerBox.append(wait);
    } else if (he.toAct === 'ai' && !he.winner) {
      const toCallAi = Math.max(0, he.currentBet - he.aiStreet);
      const wait = el('div', 'banner wait');
      wait.append(el('span', 'banner-text', T.holdem.aiThinkingTurn(toCallAi)));
      const nudge = el('button', undefined, T.nudge);
      nudge.type = 'button';
      nudge.addEventListener('click', () => void send(ctx, T, 'nudge'), { signal: ctx.signal });
      wait.append(nudge);
      bannerBox.append(wait);
    }

    // ── 德州手历史 ──
    const heHistory = el('div', 'history');
    const heToggle = el('button', 'history-toggle', T.historyToggle(ui.historyOpen, he.holdemHistory.length));
    heToggle.type = 'button';
    heToggle.addEventListener('click', () => {
      ui.historyOpen = !ui.historyOpen;
      heToggle.textContent = T.historyToggle(ui.historyOpen, he.holdemHistory.length);
      heList.classList.toggle('hidden', !ui.historyOpen);
    }, { signal: ctx.signal });
    heHistory.append(heToggle);
    const heList = el('div');
    heList.classList.toggle('hidden', !ui.historyOpen);
    for (const record of he.holdemHistory) {
      const line = el('div', 'history-line');
      line.append(el('span', undefined, `${T.holdem.roundLabel(record.round, '')} ${record.by === 'fold' ? T.holdem.foldLine : (record.playerMade ?? '')}`));
      line.append(el('span', 'history-cards', `${record.playerHole.join(' ')} vs ${record.aiHole.length ? record.aiHole.join(' ') : '??'} · ${record.board.join(' ')}`));
      const playerDelta = -record.delta;
      line.append(el('span', `delta ${playerDelta >= 0 ? 'up' : 'down'}`, `${playerDelta >= 0 ? '+' : ''}${playerDelta}`));
      heList.append(line);
    }
    heHistory.append(heList);
    if (!state.spectate) wrap.append(heHistory);
  }

  // ── 抽鬼牌桌面 ──
  // ── 抽鬼牌桌面(终局态也在此:winner 非 null 即终局,牌面留在桌上) ──
  if (state.game === 'oldmaid') {
    const omEnded = state.winner != null || !!state.spectateResult;
    const omTurnOwner = state.turnOwner ?? 'player';
    const omWinner = state.winner;
    const omPlayerCards = state.playerCards ?? [];
    const omRoundKey = state.round ?? state.version ?? 0;
    const omPlayerHandCount = state.playerHandCount ?? 0;
    const omAiHandCount = state.aiHandCount ?? 0;
    const omDiscardPairs = state.discardPairs ?? 0;
    const omLastDiscards = state.lastDiscards ?? [];
    const omScore = state.score ?? { ai: 0, player: 0 };
    const omOldmaidHistory = state.oldmaidHistory ?? [];
    const omPlays = state.oldmaidPlays ?? omOldmaidHistory.length;
    const winner = omWinner;
    const playerIsIdler = omTurnOwner !== 'player';

    const felt = el('div', 'felt');
    wrap.append(felt);

    // 对方席(上,背面)
    const aiSeat = el('div', 'seat');
    const aiHead = el('div', 'seat-head');
    aiHead.append(el('span', undefined, oppLabel));
    aiHead.append(el('span', 'seat-role', T.rolePlayer));
    aiSeat.append(aiHead);
    const aiCards = el('div', 'cards');
    const canPick = !state.spectate && !omEnded && omTurnOwner === 'player';
    for (let i = 0; i < omAiHandCount; i++) {
      const back = cardEl('', true, { key: `om-g${omPlays}-ai${i}`, kind: 'move' });
      if (canPick) {
        back.classList.add('pickable');
        const idx = i;
        back.addEventListener('click', () => void send(ctx, T, 'draw', { index: idx }), { signal: ctx.signal });
      }
      aiCards.append(back);
    }
    if (!omEnded && omAiHandCount === 0) aiCards.append(cardEl('', true));
    aiSeat.append(aiCards);
    aiSeat.append(el('div', 'total-pill', T.oldmaid.aiHand(omAiHandCount)));
    felt.append(aiSeat);

    // 中间:弃对堆
    const pot = el('div', 'pot');
    const potInner = el('div', 'pot-inner');
    potInner.append(el('div', undefined, T.oldmaid.discards(omDiscardPairs)));
    potInner.append(el('div', 'pot-num', String(omDiscardPairs)));
    const last3 = omLastDiscards ?? [];
    for (const pair of last3) {
      const pairKey = `om-g${omPlays}-pair-${pair.join('-')}`;
      const isNewPair = !seenOldmaidPairs.has(pairKey);
      seenOldmaidPairs.add(pairKey);
      const paired = el('div', isNewPair ? 'oldmaid-pair pair-pop' : 'oldmaid-pair');
      for (const text of pair) {
        const motionKey = `${pairKey}-${text}`;
        const matchedCard = cardEl(text, false, { key: motionKey, kind: 'move' });
        if (isNewPair) matchedCard.classList.add('pair-match');
        paired.append(matchedCard);
      }
      potInner.append(paired);
    }
    pot.append(potInner);
    felt.append(pot);

    // 你的席(下,明牌)
    const playerSeat = el('div', 'seat');
    const playerHead = el('div', 'seat-head');
    playerHead.append(el('span', undefined, T.me));
    playerSeat.append(playerHead);
    const playerCards = el('div', 'cards');
      for (const [i, text] of omPlayerCards.entries()) playerCards.append(cardEl(text, false, { key: `om-g${omPlays}-p${omRoundKey}-${i}-${text}`, kind: 'move' }));
    playerSeat.append(playerCards);
    const handLabel = T.oldmaid.ownerHand(omPlayerHandCount);
    playerSeat.append(el('div', 'total-pill', state.spectate ? handLabel : `${handLabel} · ${T.oldmaid.score(omScore.ai, omScore.player)}`));
    felt.append(playerSeat);

    // ── 抽鬼牌结束横幅 + 场中央的「再来一局 / 返回主菜单」 ──
    const bannerBox = el('div');
    wrap.append(bannerBox);
    if (state.spectate) {
      if (state.hiddenCard) bannerBox.append(el('div', 'hidden-reveal', T.oldmaid.hiddenReveal(state.hiddenCard)));
      showSpectateTurn(omTurnOwner);
    } else if (omEnded && winner) {
      const playerWon = winner === 'player';
      const banner = el('div', `banner ${playerWon ? 'win' : 'lose'}`);
      banner.append(el('span', 'banner-text', playerWon ? T.oldmaid.winBanner : T.oldmaid.loseBanner));
      bannerBox.append(banner);
      if (state.hiddenCard) bannerBox.append(el('div', 'hidden-reveal', T.oldmaid.hiddenReveal(state.hiddenCard)));
      // 不用回大厅重开:当场接着来,胜场与局历史延续。
      const row = el('div', 'btnrow');
      const again = el('button', 'primary', T.oldmaid.againBtn);
      again.type = 'button';
      again.addEventListener('click', () => void send(ctx, T, 'again'), { signal: ctx.signal });
      const back = el('button', undefined, T.oldmaid.backLobbyBtn);
      back.type = 'button';
      back.addEventListener('click', () => void send(ctx, T, 'leave'), { signal: ctx.signal });
      row.append(again, back);
      bannerBox.append(row);
    }

    // ── 回合操作:玩家回合点对方背面牌,无需按钮 ──
    if (canPick) {
      const banner2 = el('div', 'banner wait');
      banner2.append(el('span', 'banner-text', T.oldmaid.yourTurn));
      wrap.append(banner2);
    } else if (!state.spectate && !omEnded && omTurnOwner === 'ai') {
      const banner2 = el('div', 'banner wait');
      banner2.append(el('span', 'banner-text', T.oldmaid.aiTurn));
      wrap.append(banner2);
    }

    // ── 局历史 ──
    const omHistory = el('div', 'history');
    const omToggle = el('button', 'history-toggle', T.matchToggle(ui.matchOpen, omOldmaidHistory.length));
    omToggle.type = 'button';
    omToggle.addEventListener('click', () => {
      ui.matchOpen = !ui.matchOpen;
      omToggle.textContent = T.matchToggle(ui.matchOpen, omOldmaidHistory.length);
      omList.classList.toggle('hidden', !ui.matchOpen);
    }, { signal: ctx.signal });
    omHistory.append(omToggle);
    const omList = el('div');
    omList.classList.toggle('hidden', !ui.matchOpen);
    omOldmaidHistory.forEach((record, i) => {
      const line = el('div', 'history-line');
      const when = (record.at || '').slice(5, 16).replace('T', ' ');
      line.append(el('span', undefined, T.oldmaid.historyLine(when, record.discardPairs, record.hidden ?? '')));
      const pill = outcomePill(T, record.winner === 'player' ? 'win' : 'lose');
      line.append(pill);
      omList.append(line);
    });
    omHistory.append(omList);
    if (!state.spectate) wrap.append(omHistory);
  }

  // ── 21点道具版桌面 ──
  if (state.game === 'itemb') {
    const ibTable = el('div', 'ib-table');
    const wf = state.waitingFor ?? null;
    const shopKey = `${state.round ?? 0}:${(state.offers ?? []).map((offer) => offer.item).join(',')}`;
    if (wf === 'shop' && ui.ibShopKey !== shopKey) { ui.ibShopKey = shopKey; ui.ibShopPicked.clear(); }
    if (wf !== 'shop') { ui.ibShopKey = ''; ui.ibShopPicked.clear(); }
    const currentConfirmPhase = state.phase === 'over' || state.phase === 'matchOver' ? state.phase : wf;
    if (ui.itembConfirm && ui.itembConfirm.phase !== currentConfirmPhase) ui.itembConfirm = null;
    const phaseKey = state.phase === 'over' || state.phase === 'matchOver' ? state.phase : wf;
    const phaseLabel = phaseKey ? T.itemb.phase[phaseKey] : T.itemb.waiting;
    const askConfirm = (title: string, detail: string, action: () => void): void => {
      ui.itembConfirm = { title, detail, phase: phaseKey, action };
      if (current) render(ctx, current);
    };
    const rulesLink = el('button', 'rules-btn ib-rules-link', T.rulesBtn);
    rulesLink.type = 'button';
    rulesLink.addEventListener('click', () => {
      ui.rulesOpen = true;
      if (current) render(ctx, current);
    }, { signal: ctx.signal });
    // 非道具阶段重置点选位置(保留当前局默认 0 / 1)。
    if (wf !== 'item') { ui.ibOwnIndex = 0; ui.ibTargetIndex = 1; ui.ibItemPicked.clear(); ui.ibItemKey = ''; }
    const bankerText = state.banker === 'ai' ? T.itemb.bankerAi : T.itemb.bankerMe;
    const head = el('div', 'ib-head');
    head.append(
      el('span', 'ib-round', T.itemb.round(state.round ?? 1)),
      el('span', 'ib-banker', bankerText),
      el('span', 'ib-bet', T.itemb.baseBet(state.baseBet ?? 0)),
      el('span', 'ib-pot', T.itemb.pot(state.pot ?? 0)),
    );
    if ((state.carryOver ?? 0) > 0) head.append(el('span', 'ib-carry', T.itemb.carry(state.carryOver ?? 0)));
    head.append(rulesLink);
    ibTable.append(head, el('div', 'ib-phase', phaseLabel));

    const cardRow = el('div', 'ib-cards');
    let refreshItemPreview: (() => void) | null = null;
    // 道具阶段可点选位置:自己一张(改造/换出)与对方一张(换入/窥看),点选即更新选中索引。
    const ibPickable = wf === 'item';
    const modifiedCardIndices = (state.ibPlayerCards ?? []).flatMap((card, index) => {
      const match = card.text.match(/\((\d+)\)$/);
      if (!match) return [];
      const value = Number(match[1]);
      const rank = card.text.replace(/\(\d+\)$/, '').slice(1);
      const base = rank === 'A' ? 1 : ['J', 'Q', 'K'].includes(rank) ? 10 : Number.parseInt(rank, 10);
      return Number.isFinite(base) && value !== base ? [{ index, delta: value - base }] : [];
    });
    const sideBlock = (title: string, cards: Array<{ text: string; total: number | null }> | undefined, isMine: boolean) => {
      const b = el('div', 'ib-side');
      b.append(el('div', 'ib-side-title', title));
      const row = el('div', 'ib-card-row');
      const selIndex = isMine ? ui.ibOwnIndex : ui.ibTargetIndex;
      for (const [i, c] of (cards ?? []).entries()) {
        const hidden = c.text === T.itemb.hidden;
        const cardIdentity = hidden ? `hidden-${i}` : c.text;
        const motionKey = `ib-r${state.round ?? 0}-${isMine ? 'p' : 'a'}-${cardIdentity}`;
        const modification = isMine ? modifiedCardIndices.find((entry) => entry.index === i) : undefined;
        const ce = el('div', `ib-card ${hidden ? 'hidden' : 'face-up'}${modification ? ' modified' : ''}`);
        ce.dataset.motionKey = motionKey;
        const wasHidden = oldCardRects.has(`ib-r${state.round ?? 0}-${isMine ? 'p' : 'a'}-hidden-${i}`);
        const wasPresent = oldCardRects.has(motionKey);
        if (!wasPresent && !seenItembCards.has(motionKey)) ce.classList.add('deal-in');
        if (wasHidden && !hidden) ce.classList.add('flip-in');
        seenItembCards.add(motionKey);
        ce.append(el('span', 'ib-card-state', hidden ? T.itemb.faceDown : T.itemb.faceUp));
        ce.append(el('span', 'ib-card-face', c.text));
        if (c.total !== null) ce.append(el('span', 'ib-card-total', String(c.total)));
        if (modification) ce.append(el('span', 'ib-mod-badge', T.itemb.modifiedBy(modification.delta > 0 ? 'lighter' : 'whiskey', modification.delta)));
        if (ibPickable && i === selIndex) ce.classList.add('sel');
        if (ibPickable) ce.classList.add('pickable');
        if (ibPickable) ce.addEventListener('click', () => {
          if (isMine) ui.ibOwnIndex = i; else ui.ibTargetIndex = i;
          refreshItemPreview?.();
          if (current) render(ctx, current);
        }, { signal: ctx.signal });
        row.append(ce);
      }
      b.append(row);
      if (ibPickable) b.append(el('div', 'ib-side-hint', isMine ? T.itemb.ownCardsHint : T.itemb.oppCardsHint));
      if (isMine && cards?.length && state.ibMyTotal !== undefined && state.ibMyTotal !== null) {
        // 合计由引擎代算(软 A 记 11),不能把每张牌的点数直接硬加。
        b.append(el('div', 'ib-total', String(state.ibMyTotal)));
      }
      return b;
    };
    cardRow.append(sideBlock(T.itemb.oppCards, state.ibAiCards, false));
    cardRow.append(sideBlock(T.itemb.myCards, state.ibPlayerCards, true));
      ibTable.append(cardRow);
    ibTable.append(el('div', 'ib-face-rule', T.itemb.faceRule));

    // 道具陈列:规则是双方道具全程公开(只有用不用保密),两边都看得到对方的道具。显示道具名而非内部 id。
    const ibItemName = (id: string): string => T.itemb.itemNames[id as ItemId] ?? itemDef(id as ItemId).name;
    const itemRow = el('div', 'ib-items ib-wallet');
    itemRow.append(el('div', 'ib-item-line', `${T.itemb.items}:${(state.myItems ?? []).length ? state.myItems!.map(ibItemName).join('、') : T.itemb.noItems}`));
    itemRow.append(el('div', 'ib-item-line', T.itemb.oppItems(state.oppItemCount ?? 0, (state.oppItems ?? []).map(ibItemName).join('、'))));
    if ((state.privateReceipts ?? []).length) {
      const receiptKey = `${state.round ?? 0}:${state.privateReceipts?.join('|') ?? ''}`;
      const receipt = el('div', `ib-item-line ib-receipt${seenItembCards.has(`receipt-${receiptKey}`) ? '' : ' arrive'}`);
      seenItembCards.add(`receipt-${receiptKey}`);
      receipt.append(el('div', 'ib-side-title', T.itemb.receipt));
      for (const line of state.privateReceipts!) receipt.append(el('div', 'ib-receipt-line', line));
      itemRow.append(receipt);
    }
    ibTable.append(itemRow);

    // 结算结果横幅(只在本局已结束的 over/matchOver 阶段显示,避免上一局结果串到新一局)
    if (state.itembLastResult && (state.phase === 'over' || state.phase === 'matchOver')) {
      const r = state.itembLastResult;
      const banner = el('div', 'ib-result');
      banner.append(el('span', undefined, r.winner === 'carry'
        ? T.itemb.carryResult(r.pot)
        : T.itemb.result(r.winner === 'ai' ? T.ai : T.me, r.reason, r.pot)));
      ibTable.append(banner);
    }

    // 玩家操作区:按 waitingFor 显示对应控件
    const controlsPanel = el('div', 'ib-controls-panel');
    controlsPanel.append(el('div', 'ib-controls-title', phaseLabel));
    const controls = el('div', 'ib-controls');
    const act = (action: string, extra: Record<string, unknown> = {}) => void send(ctx, T, action, extra);
    if (wf === 'shop') {
      const choices = state.offers ?? [];
      const shopTitle = el('div', 'ib-controls-title', T.itemb.shopTitle);
      controlsPanel.replaceChildren(shopTitle);
      const shopHint = el('div', 'ib-controls-hint', T.itemb.shopNoSelection);
      controlsPanel.append(shopHint);
      const currentItems = (state.myItems ?? []).length;
      controlsPanel.append(el('div', 'ib-shop-capacity', `${currentItems}/3 ${T.itemb.items} · ${Math.max(0, 3 - currentItems)} ${T.itemb.shopSlotsLeft}`));
      // 满手时提供弃牌入口:否则 3 件在手既不能选也不能买。
      if (currentItems >= 3) {
        const discardWrap = el('div', 'ib-shop-discard');
        discardWrap.append(el('div', 'ib-controls-hint', T.itemb.shopFullHint));
        for (const [i, id] of (state.myItems ?? []).entries()) {
          const name = ibItemName(id);
          const discardBtn = el('button', undefined, T.itemb.discardNamed(name));
          discardBtn.type = 'button';
          discardBtn.addEventListener('click', () => askConfirm(T.itemb.discardNamed(name), T.itemb.confirmDiscard(name), () => act('ib-discard', { index: i })), { signal: ctx.signal });
          discardWrap.append(discardBtn);
        }
        controlsPanel.append(discardWrap);
      }
      const shopCards = el('div', 'ib-shop-grid');
      let totalCost = 0;
      for (const o of choices) {
        const def = itemDef(o.item as ItemId);
        const itemLabel = T.itemb.itemNames[o.item as ItemId] ?? def.name;
        const effectLabel = T.itemb.itemEffects[o.item as ItemId] ?? def.effect;
        const selected = ui.ibShopPicked.has(o.item);
        const btn = el('button', `ib-shop-card ${selected ? 'sel' : ''}`, '');
        btn.type = 'button';
        btn.setAttribute('aria-pressed', String(selected));
        btn.append(el('span', 'ib-shop-name', itemLabel), el('span', 'ib-shop-price', `${o.price} ${T.chips}`), el('span', 'ib-shop-effect', effectLabel));
        btn.addEventListener('click', () => {
          if (ui.ibShopPicked.has(o.item)) ui.ibShopPicked.delete(o.item);
          else if (ui.ibShopPicked.size < 3 && (state.myItems ?? []).length + ui.ibShopPicked.size < 3) ui.ibShopPicked.add(o.item);
          if (current) render(ctx, current);
        }, { signal: ctx.signal });
        shopCards.append(btn);
      }
      totalCost = choices.filter((o) => ui.ibShopPicked.has(o.item)).reduce((sum, o) => sum + o.price, 0);
      controlsPanel.append(shopCards, el('div', 'ib-shop-summary', T.itemb.shopSelected(ui.ibShopPicked.size, totalCost)));
      const shopActions = el('div', 'ib-controls');
      const buy = el('button', 'primary', T.itemb.shopBuy);
      buy.type = 'button';
      buy.disabled = ui.ibShopPicked.size === 0 || totalCost > (state.playerChips ?? 0);
      buy.addEventListener('click', () => askConfirm(T.itemb.shopBuy, T.itemb.confirmBuy(ui.ibShopPicked.size, totalCost), () => act('ib-shop', { ids: [...ui.ibShopPicked] })), { signal: ctx.signal });
      const back = el('button', undefined, T.itemb.shopBack);
      back.type = 'button';
      back.addEventListener('click', () => { ui.ibShopPicked.clear(); ui.ibShopKey = ''; if (current) render(ctx, current); }, { signal: ctx.signal });
      const skip = el('button', 'danger', T.itemb.shopPass);
      skip.type = 'button';
      skip.addEventListener('click', () => askConfirm(T.itemb.shopPass, T.itemb.confirmPass, () => act('ib-shop', { ids: [] })), { signal: ctx.signal });
      shopActions.append(buy, back, skip);
      controlsPanel.append(shopActions);
    } else if (wf === 'decide') {
      for (const [choice, label] of [['draw', T.itemb.draw], ['stand', T.itemb.stand], ['fold', T.itemb.fold]] as const) {
        const btn = el('button', choice === 'fold' ? 'danger' : 'primary', label);
        btn.type = 'button';
        btn.addEventListener('click', () => askConfirm(label, T.itemb.confirmDecision(label), () => act('ib-decide', { choice })), { signal: ctx.signal });
        controls.append(btn);
      }
    } else if (wf === 'item') {
      const myItems = state.myItems ?? [];
      // 选中集合持久化在 ui 里:点目标牌/重渲染不丢已选道具;局面或物品变化时才清空。
      const itemKey = `${state.round ?? 0}:${state.phase ?? ''}:${myItems.join(',')}:${(state.ibPlayerCards ?? []).map((c) => c.text).join('|')}`;
      if (ui.ibItemKey !== itemKey) { ui.ibItemKey = itemKey; ui.ibItemPicked.clear(); }
      const chosen = ui.ibItemPicked;
      for (const index of [...chosen]) if (index < 0 || index >= myItems.length) chosen.delete(index);
      const rankOfCardText = (text: string): number | null => {
        const cleaned = text.replace(/\(\d+\)$/, '');
        const rank = cleaned.slice(1);
        if (rank === 'A') return 1;
        if (rank === 'J') return 11;
        if (rank === 'Q') return 12;
        if (rank === 'K') return 13;
        const n = Number.parseInt(rank, 10);
        return Number.isFinite(n) ? n : null;
      };
      const selectionPreview = el('div', 'ib-preview');
      let previewLine: string | null = null;
      const updateSelectionPreview = (): void => {
        selectionPreview.hidden = chosen.size === 0;
        const lighterIndex = [...chosen].find((index) => myItems[index] === 'lighter' || myItems[index] === 'whiskey') ?? -1;
        const magnifierIndex = [...chosen].find((index) => myItems[index] === 'magnifier') ?? -1;
        const ownCard = state.ibPlayerCards?.[ui.ibOwnIndex];
        const oppCard = state.ibAiCards?.[ui.ibTargetIndex];
        selectionPreview.classList.remove('warning');
        if (lighterIndex >= 0 && ownCard) {
          const item = myItems[lighterIndex]!;
          const value = ownCard.total;
          const rank = rankOfCardText(ownCard.text);
          const maxRank = item === 'lighter' ? 9 : 10;
          if (value === null) {
            previewLine = '';
          } else if (ownCard.text.includes('(') || rank === null || rank > maxRank) {
            // 与引擎 ibModifiable 同一套边界:打火机仅 A–9,威士忌仅 A–10(J/Q/K 无效)。
            selectionPreview.classList.add('warning');
            previewLine = T.itemb.itemInvalidTarget;
          } else {
            const delta = item === 'lighter' ? 1 : -1;
            previewLine = T.itemb.itemPreview(ibItemName(item), ui.ibOwnIndex + 1, value, value + delta);
          }
        } else if (magnifierIndex >= 0) {
          const hidden = oppCard?.text.includes('🂠') === true;
          selectionPreview.classList.toggle('warning', !hidden);
          previewLine = !oppCard ? '' : hidden ? T.itemb.magnifierPreview(ui.ibTargetIndex + 1) : T.itemb.magnifierTargetFaceUp;
        } else {
          previewLine = null;
        }
        selectionPreview.textContent = chosen.size ? previewLine ?? '' : '';
      };
      refreshItemPreview = updateSelectionPreview;
      const use = el('button', 'primary', T.itemb.useItems);
      use.type = 'button';
      use.disabled = chosen.size === 0;
      for (const [i, item] of myItems.entries()) {
        const btn = el('button', `ib-offer${chosen.has(i) ? ' sel' : ''}`, '');
        btn.append(el('span', 'ib-offer-name', ibItemName(item)), el('span', 'ib-offer-effect', T.itemb.itemNameEffects[item as 'lighter' | 'whiskey' | 'magnifier'] ?? T.itemb.itemEffects[item as ItemId] ?? itemDef(item as ItemId).effect));
        btn.type = 'button';
        btn.addEventListener('click', () => {
          if (chosen.has(i)) chosen.delete(i);
          else if (chosen.size < 2) chosen.add(i);
          btn.classList.toggle('sel', chosen.has(i));
          use.disabled = chosen.size === 0;
          updateSelectionPreview();
        }, { signal: ctx.signal });
        controls.append(btn);
      }
      // 点选位置决定索引:改造用自己的牌;换牌/窥看用对方的牌(点选高亮见牌区)。
      controlsPanel.append(el('div', 'ib-controls-hint', myItems.length ? T.itemb.pickHint(ui.ibOwnIndex + 1, ui.ibTargetIndex + 1) : T.itemb.noItemsHint));
      updateSelectionPreview();
      controlsPanel.append(selectionPreview);
      use.addEventListener('click', () => {
        const selectedUses = [...chosen].map((i) => {
          const id = myItems[i]!;
          if (id === 'lighter' || id === 'whiskey') return { item: id, cardIndex: ui.ibOwnIndex };
          if (id === 'hat') return { item: id, ownIndex: ui.ibOwnIndex, targetIndex: ui.ibTargetIndex };
          if (id === 'magnifier') return { item: id, targetIndex: ui.ibTargetIndex };
          return { item: id };
        });
        askConfirm(T.itemb.useItems, T.itemb.confirmUse, () => act('ib-use', { uses: selectedUses }));
      }, { signal: ctx.signal });
      controls.append(use);
      const skipItems = el('button', undefined, T.itemb.skipItems);
      skipItems.type = 'button';
      skipItems.addEventListener('click', () => askConfirm(T.itemb.skipItems, T.itemb.confirmSkipItems, () => act('ib-use', { uses: [] })), { signal: ctx.signal });
      controls.append(skipItems);
      // 满手时提供弃牌:弃选中的那件(未选则弃第一件)。
      if (myItems.length >= 3) {
        const discard = el('button', undefined, T.itemb.discard);
        discard.type = 'button';
        discard.addEventListener('click', () => act('ib-discard', { index: chosen.size ? Math.min(...chosen) : 0 }), { signal: ctx.signal });
        controls.append(discard);
      }
    } else if (wf === 'glue') {
      // 候选按钮直接显示牌面与改造点数,不再是"第几张"盲选。
      for (const [i, c] of (state.glueChoices ?? []).entries()) {
        const face = formatCard(c) + (c.value !== undefined ? `(${c.value})` : '');
        const btn = el('button', 'primary', `${T.itemb.glue}: ${face}`);
        btn.type = 'button';
        btn.addEventListener('click', () => act('ib-glue', { index: i }), { signal: ctx.signal });
        controls.append(btn);
      }
    } else if (wf === 'raise') {
      const cap = state.raise?.cap ?? 0;
      const forced = state.raise?.forced === true;
      if (forced || cap >= 10) {
        const amount = Math.max(10, Math.min(cap, state.baseBet ?? cap));
        const actual = forced
          ? Math.min(state.playerChips ?? 0, state.raise?.bankerBonus ? 100 + amount : Math.max(100, amount))
          : amount;
        const raise = el('button', 'primary', `${T.itemb.raise}(${actual})`);
        raise.type = 'button';
        raise.addEventListener('click', () => askConfirm(T.itemb.raise, T.itemb.confirmRaise(actual), () => act('ib-raise', { amount })), { signal: ctx.signal });
        controls.append(raise);
      }
      if (!forced) {
        const pass = el('button', undefined, T.itemb.pass);
        pass.type = 'button';
        pass.addEventListener('click', () => askConfirm(T.itemb.pass, T.itemb.confirmPassRaise, () => act('ib-raise', {})), { signal: ctx.signal });
        controls.append(pass);
      }
    } else if (wf === 'call') {
      const call = el('button', 'primary', T.itemb.call);
      call.type = 'button';
      call.addEventListener('click', () => askConfirm(T.itemb.call, T.itemb.confirmCall, () => act('ib-call', { call: true })), { signal: ctx.signal });
      const noCall = el('button', undefined, T.itemb.noCall);
      noCall.type = 'button';
      noCall.addEventListener('click', () => askConfirm(T.itemb.noCall, T.itemb.confirmFoldToRaise, () => act('ib-call', { call: false })), { signal: ctx.signal });
      controls.append(call, noCall);
    } else if (state.phase === 'over') {
      const next = el('button', 'primary', T.itemb.nextRound);
      next.type = 'button';
      next.addEventListener('click', () => act('ib-next'), { signal: ctx.signal });
      controls.append(next);
    } else if (state.phase === 'matchOver') {
      const again = el('button', 'primary', T.itemb.playAgain);
      again.type = 'button';
      again.addEventListener('click', () => act('againItemb'), { signal: ctx.signal });
      controls.append(again);
    } else {
      controls.append(el('span', 'ib-wait', T.itemb.waiting));
    }
    controlsPanel.append(controls);
    ibTable.append(controlsPanel);
    wrap.append(ibTable);

    if (ui.itembConfirm) {
      const pending = ui.itembConfirm;
      const overlay = el('div', 'ib-confirm-overlay');
      const card = el('section', 'ib-confirm-card');
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-modal', 'true');
      card.setAttribute('aria-label', pending.title);
      card.append(el('h3', 'ib-confirm-title', pending.title), el('div', 'ib-confirm-detail', pending.detail));
      const actions = el('div', 'ib-confirm-actions');
      const cancel = el('button', undefined, T.itemb.cancel);
      cancel.type = 'button';
      cancel.addEventListener('click', () => {
        ui.itembConfirm = null;
        if (current) render(ctx, current);
      }, { signal: ctx.signal });
      const confirm = el('button', 'primary', T.itemb.confirm);
      confirm.type = 'button';
      confirm.addEventListener('click', () => {
        ui.itembConfirm = null;
        pending.action();
      }, { signal: ctx.signal });
      actions.append(cancel, confirm);
      card.append(actions);
      overlay.append(card);
      wrap.append(overlay);
      const closeConfirm = (): void => {
        ui.itembConfirm = null;
        if (current) render(ctx, current);
      };
      overlay.tabIndex = -1;
      overlay.addEventListener('click', (event) => { if (event.target === overlay) closeConfirm(); }, { signal: ctx.signal });
      overlay.addEventListener('keydown', (event) => { if ((event as KeyboardEvent).key === 'Escape') closeConfirm(); }, { signal: ctx.signal });
      bindEsc(closeConfirm);
      overlay.focus();
    }
  }

  // ── 花札桌面 ──
  if (state.game === 'hanafuda') {
    // SVG defs 全文档注入一次;面板重渲染不会重复。
    if (!document.getElementById('hanafuda-svg-defs')) {
      const defsHost = document.createElement('div');
      defsHost.id = 'hanafuda-svg-defs';
      defsHost.style.display = 'none';
      defsHost.innerHTML = HANAFUDA_SVG_DEFS;
      document.body.append(defsHost);
    }
    const hfTurnOwner = state.turnOwner ?? 'player';
    const hfPickOwner = state.pickOwner ?? null;
    const hfEnded = state.matchOver === true;
    const hfPlayerCanPlay = !state.spectate && !hfEnded && hfTurnOwner === 'player' && state.phase === 'playHand' && !hfPickOwner;

    /** 一张花札牌面(SVG)。canPlay = 玩家可点(出手牌或选场牌);悬停显示牌名与类别。 */
    function hanaEl(card: { r: number; s: number; id: number }, canPlay: boolean, onPlay?: () => void): HTMLElement {
      const d = el('div', 'hcard' + (canPlay ? ' pickable' : ''));
      const motionKey = `hf-${state.round ?? 0}-${card.id}`;
      d.dataset.motionKey = motionKey;
      d.setAttribute('data-tip', hanafudaCardLabel(card.r, card.s));
      d.innerHTML = hanafudaCardSvg(card.r, card.s, card.id);
      if (!seenHanafudaCards.has(motionKey)) { d.classList.add('deal-in'); seenHanafudaCards.add(motionKey); }
      if (canPlay && onPlay) d.addEventListener('click', onPlay, { signal: ctx.signal });
      return d;
    }
    /** 收集区缩略:四列小牌。 */
    function collectEl(view: HanafudaCollectView): HTMLElement {
      const box = el('div', 'hf-collect');
      const groups: Array<[string, string[]]> = [['光', view.light], ['种', view.tane], ['短', view.tan], ['粕', view.kasu]];
      for (const [label, cards] of groups) {
        const col = el('div', 'hf-col');
        col.append(el('span', 'hf-col-label', label));
        for (const name of cards) col.append(el('span', 'hf-chip', name));
        if (!cards.length) col.append(el('span', 'hf-col-empty', '—'));
        box.append(col);
      }
      return box;
    }

    const felt = el('div', 'felt hanafuda');
    wrap.append(felt);

    // 对方席:手牌背面 + 收集区
    const aiSeat = el('div', 'seat');
    const aiHead = el('div', 'seat-head');
    aiHead.append(el('span', undefined, oppLabel), el('span', 'total-pill', T.hanafuda.collectLabel(state.aiCollect?.light.length ?? 0, state.aiCollect?.tane.length ?? 0, state.aiCollect?.tan.length ?? 0, state.aiCollect?.kasu.length ?? 0)));
    aiSeat.append(aiHead);
    const aiBacks = el('div', 'cards');
    for (let i = 0; i < (state.aiHandCount ?? 0); i++) {
      const back = cardEl('', true, { key: `hf-${state.round ?? 0}-ai-back-${i}`, kind: 'move' });
      back.classList.add('hf-back');
      aiBacks.append(back);
    }
    aiSeat.append(aiBacks);
    const aiCollectRow = el('div', 'hf-collect');
    const aiGroups: Array<[string, string[]]> = [['光', state.aiCollect?.light ?? []], ['种', state.aiCollect?.tane ?? []], ['短', state.aiCollect?.tan ?? []], ['粕', state.aiCollect?.kasu ?? []]];
    for (const [label, cards] of aiGroups) {
      const col = el('div', 'hf-col');
      col.append(el('span', 'hf-col-label', label));
      for (const name of cards) {
        const chip = el('span', 'hf-chip', name);
        chip.title = name;
        col.append(chip);
      }
      if (!cards.length) col.append(el('span', 'hf-col-empty', '—'));
      aiCollectRow.append(col);
    }
    aiSeat.append(aiCollectRow);
    felt.append(aiSeat);

    // 中央:役分横幅 + 场牌 + 山札
    const pot = el('div', 'pot');
    const potInner = el('div', 'pot-inner');
    potInner.append(el('div', 'pot-num', T.hanafuda.scoreLabel(state.playerScore ?? 0, state.aiScore ?? 0)));
    const meta: string[] = [];
    // 联机花札是一手一局的单局制,不下发 matchScores:没有累计文就不渲染这一段,别显示「累计文 0 — 0」。
    if (state.matchScores) meta.push(T.hanafuda.matchLabel(state.matchScores.player ?? 0, state.matchScores.ai ?? 0));
    meta.push(T.hanafuda.deckLabel(state.deckCount ?? 0));
    potInner.append(el('div', undefined, meta.join(' · ')));
    if ((state.newYaku ?? []).length) potInner.append(el('div', 'hf-yaku', T.hanafuda.yakuBanner((state.newYaku ?? []).join(' · '))));
    pot.append(potInner);
    felt.append(pot);

    const reveal = state.hanafudaLastReveal;
    if (reveal) {
      const shown = el('div', 'pot-inner');
      shown.append(el('div', undefined, T.hanafuda.revealLabel(reveal.round, reveal.side === 'ai' ? oppLabel : T.me)));
      const row = el('div', 'cards');
      const revealKey = `hf-reveal-${reveal.round}-${reveal.side}-${reveal.card.id}`;
      const revealCard = hanaEl(reveal.card, false);
      if (!seenHanafudaReveals.has(revealKey)) {
        revealCard.classList.add('flip-in', 'pair-match');
        seenHanafudaReveals.add(revealKey);
      }
      row.append(revealCard, el('span', undefined, hanafudaCardLabel(reveal.card.r, reveal.card.s)));
      shown.append(row);
      felt.append(shown);
    }

    const fieldRow = el('div', 'cards hf-field');
    for (const [fieldIndex, card] of (state.fieldCards ?? []).entries()) {
      const key = hanafudaCardKey({ rank: card.r, suit: card.s, id: card.id });
      const index = state.hanafudaPickKeys?.indexOf(key) ?? fieldIndex;
      const pickable = hfPickOwner === 'player' && index >= 0;
      const node = hanaEl(card, pickable && !state.spectate, () => void send(ctx, T, 'hanafudaPick', { index, ...(state.hanafudaPickKeys ? { cardKey: key } : {}) }));
      node.dataset.motionKey = `hf-${state.round ?? 0}-${card.id}`;
      if (pickable) node.classList.add('hf-pick');
      fieldRow.append(node);
    }
    felt.append(fieldRow);
    if (!state.spectate && hfPickOwner === 'player') {
      const pickBanner = el('div', 'banner wait');
      pickBanner.append(el('span', 'banner-text', T.hanafuda.pickPrompt));
      felt.append(pickBanner);
    }

    // 你的席:收集区 + 手牌(明牌,可点打出)
    const playerSeat = el('div', 'seat');
    const playerCollectRow = el('div', 'hf-collect');
    const playerGroups: Array<[string, string[]]> = [['光', state.playerCollect?.light ?? []], ['种', state.playerCollect?.tane ?? []], ['短', state.playerCollect?.tan ?? []], ['粕', state.playerCollect?.kasu ?? []]];
    for (const [label, cards] of playerGroups) {
      const col = el('div', 'hf-col');
      col.append(el('span', 'hf-col-label', label));
      for (const name of cards) {
        const chip = el('span', 'hf-chip', name);
        chip.title = name;
        col.append(chip);
      }
      if (!cards.length) col.append(el('span', 'hf-col-empty', '—'));
      playerCollectRow.append(col);
    }
    playerSeat.append(playerCollectRow);
    const playerRow = el('div', 'cards');
    const playerCardsView = state.handCards ?? [];
    playerCardsView.forEach((card, i) => {
      const handCard = hanaEl(card, hfPlayerCanPlay, () => void send(ctx, T, 'hanafudaPlay', { index: i }));
      handCard.dataset.motionKey = `hf-${state.round ?? 0}-${card.id}`;
      if (hfPlayerCanPlay) {
        const matches = Array.from(fieldRow.children).filter((_, j) => state.fieldCards?.[j]?.r === card.r);
        const highlight = (on: boolean) => matches.forEach(node => node.classList.toggle('hf-match', on));
        handCard.tabIndex = 0;
        handCard.setAttribute('role', 'button');
        handCard.setAttribute('aria-label', hanafudaCardLabel(card.r, card.s));
        handCard.addEventListener('mouseenter', () => highlight(true));
        handCard.addEventListener('mouseleave', () => highlight(false));
        handCard.addEventListener('focus', () => highlight(true));
        handCard.addEventListener('blur', () => highlight(false));
        handCard.addEventListener('keydown', e => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!e.repeat) handCard.click(); }
        });
      }
      playerRow.append(handCard);
    });
    if (!hfEnded && (state.handCards ?? []).length === 0) playerRow.append(el('div', 'casino-idle', '—'));
    playerSeat.append(playerRow);
    const playerHead = el('div', 'seat-head');
    playerHead.append(el('span', undefined, T.me), el('span', 'total-pill', T.hanafuda.scoreLabel(state.playerScore ?? 0, state.aiScore ?? 0)));
    playerSeat.append(playerHead);
    felt.append(playerSeat);
    wrap.append(felt);

    if (!state.spectate && !hfEnded && state.playerCollect) {
      const mine = state.playerCollect;
      const progress = el('details', 'table-notes hf-progress');
      progress.open = ui.progressOpen;
      progress.addEventListener('toggle', () => { if (progress.isConnected) ui.progressOpen = progress.open; });
      const hits = state.hanafudaHits ?? [];
      progress.append(el('summary', undefined, [T.assist.progress, ...hits.map(h => `${h.name} +${h.points}`)].join(' · ')));
      const list = el('div', 'hf-progress-list');
      const counts = (name: string, n: number, goal: number) => {
        if (n < goal) list.append(el('span', undefined, `${name}  ${n}/${goal}`));
      };
      const rain = mine.light.includes(hanafudaCardName(11, 0));
      const lights = mine.light.length;
      if (lights < 3 && !rain) counts('三光', lights, 3);
      else if (lights < 4) counts(rain ? '雨四光' : '四光', lights, 4);
      else counts('五光', lights, 5);
      counts('种', mine.tane.length, 5);
      counts('短册', mine.tan.length, 5);
      counts('粕', mine.kasu.length, 10);
      const owned = new Set(Object.values(mine).flat());
      const taken = new Set(Object.values(state.aiCollect ?? {}).flat());
      const group = (name: string, ...cards: [number, number][]) => {
        const missing = cards.map(([r,s]) => hanafudaCardName(r,s)).filter(card => !owned.has(card));
        if (!missing.length) return;
        const blocked = missing.filter(card => taken.has(card));
        const note = blocked.length ? `${T.assist.blocked} ${blocked.join('、')}` : `${T.assist.missing} ${missing.join('、')}`;
        list.append(el('span', undefined, `${name}  ${cards.length - missing.length}/${cards.length} · ${note}`));
      };
      group('猪鹿蝶', [7,1], [10,1], [6,1]);
      group('赤短', [1,3], [2,3], [3,3]);
      group('青短', [6,3], [9,3], [10,3]);
      group('花见酒', [3,0], [9,1]);
      group('月见酒', [8,0], [9,1]);
      progress.append(list);
      wrap.append(progress);
      const preview = state.stopPreview;
      if (preview) {
        const formula = [String(preview.base)];
        if (preview.seven) formula.push(`×2 (${T.assist.seven})`);
        if (preview.oppKoikoi) formula.push(`×2 (${T.assist.counter})`);
        const note = formula.length > 1 ? ` · ${formula.join(' ')}` : '';
        wrap.append(el('div', 'hf-preview', `${T.assist.stop} +${T.yakuPoints(preview.total)}${note}`));
      }
    }

    // ── 决策:こいこい / 收手 ──
    if (state.spectate) {
      showSpectateTurn(hfPickOwner ?? hfTurnOwner);
    } else if (!hfEnded && state.phase === 'decide' && hfTurnOwner === 'player') {
      const row = el('div', 'btnrow');
      // 手牌已尽时こいこい只会把已成役的分拖成流局(引擎也按收手处理):只给收手并说明原因。
      if ((state.handCards ?? []).length === 0) {
        const hint = el('div', 'banner wait');
        hint.append(el('span', 'banner-text', T.hanafuda.koikoiNoHand));
        wrap.append(hint);
      } else {
        const koikoi = el('button', 'primary', T.hanafuda.koikoiBtn);
        koikoi.type = 'button';
        koikoi.addEventListener('click', () => void send(ctx, T, 'hanafudaKoikoi'), { signal: ctx.signal });
        row.append(koikoi);
      }
      const stop = el('button', 'danger', T.hanafuda.stopBtn);
      stop.type = 'button';
      stop.addEventListener('click', () => void send(ctx, T, 'hanafudaStop'), { signal: ctx.signal });
      row.append(stop);
      wrap.append(row);
    } else if (!hfEnded && hfPickOwner === 'player') {
      // pick 提示已在场牌下方;此占位避免空操作区
    } else if (!hfEnded && hfTurnOwner === 'ai') {
      const banner2 = el('div', 'banner wait');
      banner2.append(el('span', 'banner-text', state.phase === 'decide' ? T.hanafuda.aiTurn : T.hanafuda.aiTurn));
      wrap.append(banner2);
    } else if (!hfEnded && hfPlayerCanPlay) {
      const banner2 = el('div', 'banner wait');
      banner2.append(el('span', 'banner-text', T.hanafuda.yourTurn));
      wrap.append(banner2);
    }

    // ── 终局横幅 + 再来一场 ──
    if (hfEnded && !state.spectate) {
      const bannerBox = el('div');
      wrap.append(bannerBox);
      const ai = state.matchScores?.ai ?? 0;
      const p = state.matchScores?.player ?? 0;
      const win = (state.finalWinner ?? 'draw') === 'player';
      const tie = (state.finalWinner ?? 'draw') === 'draw';
      const banner = el('div', `banner ${tie ? 'push' : win ? 'win' : 'lose'}`);
      banner.append(el('span', 'banner-text', tie ? T.hanafuda.tieBanner(ai, p) : win ? T.hanafuda.winBanner(p, ai) : T.hanafuda.loseBanner(ai, p)));
      bannerBox.append(banner);
      const row = el('div', 'btnrow');
      const again = el('button', 'primary', T.hanafuda.againBtn);
      again.type = 'button';
      again.addEventListener('click', () => void send(ctx, T, 'againHanafuda'), { signal: ctx.signal });
      const back = el('button', undefined, T.oldmaid.backLobbyBtn);
      back.type = 'button';
      back.addEventListener('click', () => void send(ctx, T, 'leave'), { signal: ctx.signal });
      row.append(again, back);
      bannerBox.append(row);
    }

    // ── 局历史 ──
    const hfHistory = el('div', 'history');
    const hfRecords = state.hanafudaHistory ?? [];
    const hfToggle = el('button', 'history-toggle', T.matchToggle(ui.matchOpen, hfRecords.length));
    hfToggle.type = 'button';
    hfToggle.addEventListener('click', () => {
      ui.matchOpen = !ui.matchOpen;
      hfToggle.textContent = T.matchToggle(ui.matchOpen, hfRecords.length);
      hfList.classList.toggle('hidden', !ui.matchOpen);
    }, { signal: ctx.signal });
    hfHistory.append(hfToggle);
    const hfList = el('div');
    hfList.classList.toggle('hidden', !ui.matchOpen);
    hfRecords.forEach((record) => {
      const line = el('div', 'history-line');
      const when = (record.at || '').slice(5, 16).replace('T', ' ');
      const winnerText = record.winner === 'player' ? T.hanafuda.winnerYou
        : record.winner === 'ai' ? T.hanafuda.winnerOpp : T.hanafuda.winnerDraw;
      line.append(el('span', undefined, T.hanafuda.historyLine(when, record.round, winnerText, record.aiScore, record.playerScore)));
      const pill = outcomePill(T, record.winner === 'player' ? 'win' : record.winner === 'ai' ? 'lose' : 'push');
      line.append(pill);
      hfList.append(line);
    });
    hfHistory.append(hfList);
    if (!state.spectate) wrap.append(hfHistory);
  }

  // ── 21 点手历史 ──
  if (state.spectate && state.activity?.length) {
    const log = el('details', 'table-notes table-activity');
    log.open = ui.activityOpen;
    log.addEventListener('toggle', () => { if (log.isConnected) ui.activityOpen = log.open; });
    const list = el('ol');
    for (const entry of [...state.activity].reverse()) {
      const who = entry.action === 'push' ? '' : `${entry.self ? T.online.selfSide : oppLabel} `;
      const amount = entry.amount === undefined ? '' : ` ${entry.amount}`;
      const move = `${who}${T.assist.move[entry.action]}${amount}`;
      const line = entry.street ? T.holdem.roundLabel(entry.round, `${T.holdem.phaseName[entry.street]} · ${move}`)
        : T.holdem.roundLabel(entry.round, move);
      list.append(el('li', undefined, line));
    }
    log.append(el('summary', undefined, `${T.assist.log} · ${list.firstElementChild?.textContent}`), list);
    wrap.append(log);
  }

  if (!state.spectate && state.game === 'blackjack') {
    const history = el('div', 'history');
    const toggle = el('button', 'history-toggle', T.historyToggle(ui.historyOpen, (state.history ?? []).length));
    toggle.type = 'button';
    toggle.addEventListener('click', () => {
      ui.historyOpen = !ui.historyOpen;
      toggle.textContent = T.historyToggle(ui.historyOpen, (state.history ?? []).length);
      list.classList.toggle('hidden', !ui.historyOpen);
    }, { signal: ctx.signal });
    history.append(toggle);
    const list = el('div');
    list.classList.toggle('hidden', !ui.historyOpen);
    for (const record of state.history ?? []) {
      const line = el('div', 'history-line');
      line.append(el('span', undefined, `${T.roundLabel(record.round, record.dealer === 'ai' ? T.historyDealerAI : T.historyDealerMe, '')} ${T.chips} ${record.bet}`));
      const handsText = record.hands.map((h) => `${h.cards.join(' ')}(${T.outcome[h.outcome] ?? h.outcome})`).join(' / ');
      line.append(el('span', 'history-cards', `${handsText} vs ${record.dealerCards.join(' ')}`));
      if (record.insurance > 0) {
        line.append(el('span', undefined, `${T.chips} ${record.insurance}${record.insuranceWon ? ' ✓' : ' ✗'}`));
      }
      const playerDelta = record.dealer === 'ai' ? record.delta : -record.delta;
      line.append(el('span', `delta ${playerDelta >= 0 ? 'up' : 'down'}`, `${playerDelta >= 0 ? '+' : ''}${playerDelta}`));
      list.append(line);
    }
    history.append(list);
    wrap.append(history);
  }

  // ── 场次记录(21 点 / 德州共用) ──
  const matches = state.matches ?? [];
  if (!state.spectate && (state.game === 'blackjack' || state.game === 'holdem' || matches.length > 0)) {
    const matchBox = el('div', 'history');
    const matchToggle = el('button', 'history-toggle', T.matchToggle(ui.matchOpen, matches.length));
    matchToggle.type = 'button';
    matchToggle.addEventListener('click', () => {
      ui.matchOpen = !ui.matchOpen;
      matchToggle.textContent = T.matchToggle(ui.matchOpen, matches.length);
      matchList.classList.toggle('hidden', !ui.matchOpen);
    }, { signal: ctx.signal });
    matchBox.append(matchToggle);
    const matchList = el('div');
    matchList.classList.toggle('hidden', !ui.matchOpen);
    if (!matches.length) matchList.append(el('div', 'casino-idle', T.matchEmpty));
    for (const match of matches) {
      const line = el('div', 'history-line');
      const when = (match.at || '').slice(5, 16).replace('T', ' ');
      line.append(el('span', undefined, T.matchLine(when, match.rounds, match.aiChips, match.playerChips, match.winner, match.playerNet)));
      line.append(el('span', 'history-cards', `AI ${match.aiChips} / ${T.me} ${match.playerChips}`));
      line.append(el('span', `delta ${match.winner === 'player' ? 'up' : match.winner === 'ai' ? 'down' : ''}`, T.matchWinner[match.winner]));
      matchList.append(line);
    }
    matchBox.append(matchList);
    wrap.append(matchBox);
  }

  // ── 规则浮层(仅对局中;回大厅即收起;Esc 可关) ──
  if (state.game === null) ui.rulesOpen = false;
  if (state.game === null || state.game !== 'hanafuda') ui.yakuOpen = false;
  if (ui.rulesOpen) {
    wrap.append(buildRules(ctx, T, state.game, () => { ui.rulesOpen = false; if (current) render(ctx, current); }));
    bindEsc(() => {
      ui.rulesOpen = false;
      if (current) render(ctx, current);
    });
  }
  // ── 花札役种表浮层(与规则浮层互斥;Esc 可关) ──
  if (ui.yakuOpen && state.game === 'hanafuda') {
    wrap.append(buildYaku(ctx, T, state.hanafudaScores, () => { ui.yakuOpen = false; if (current) render(ctx, current); }));
    bindEsc(() => {
      ui.yakuOpen = false;
      if (current) render(ctx, current);
    });
  }

  // ── 错误条 ──
  wrap.append(el('div', 'casino-error'));
  root.querySelectorAll<HTMLElement>('[data-motion-key]').forEach((card) => {
    const key = card.dataset.motionKey;
    const before = key ? oldCardRects.get(key) : undefined;
    if (key) {
      const after = card.getBoundingClientRect();
      if (!card.classList.contains('deal-in') && !card.classList.contains('flip-in') && before && before.width > 0 && before.height > 0) {
        const dx = before.left - after.left;
        const dy = before.top - after.top;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
          card.style.setProperty('--card-dx', `${dx}px`);
          card.style.setProperty('--card-dy', `${dy}px`);
          card.style.setProperty('--card-rot', `${Math.max(-7, Math.min(7, dx / 18))}deg`);
          card.classList.add('card-travel');
        }
      }
      cardRects.set(key, after);
    }
  });
  previousCardRects.set(ctx, cardRects);
}

/** 规则说明浮层:右上角按钮展开;内容随桌面当前游戏切换,空桌时所有游戏的规则都给(按浏览器语言)。 */
export default {
  panels: {
    table: {
      async mount(ctx: WebUiPanelContext): Promise<void> {
        ctx.stream({
          message: (text) => {
            // 联机页有自己的 1s 轮询;本地对局的广播流不在联机页整页重渲染(会打断弹窗与轮询)。
            if (ui.lobbyMode === 'online') return;
            try {
              render(ctx, JSON.parse(text) as Snapshot);
            } catch {
              // 坏帧忽略;以下一次推送为准。
            }
          },
        });
        try {
          render(ctx, await ctx.invoke<Snapshot>('state'));
        } catch (err) {
          const box = el('div', 'casino-error', err instanceof Error ? err.message : String(err));
          ctx.root.append(box);
        }
      },
    },
  },
};
