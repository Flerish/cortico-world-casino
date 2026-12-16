/**
 * 21 点道具版(id `itemb`)的纯逻辑引擎。
 * 状态可 JSON 序列化,存进 table.ts 的 itemBlackjack 段;随机源注入,便于定牌测试。
 * 双人(ai / player)对局:每局随机定庄闲、递增注、密封同时提交、道具在抽牌后开牌前生效、
 * 揭示后一轮加注、爆牌/双停结算。所有"看到什么"由 viewFor 统一裁切(信息红线)。
 */
import { formatCard, freshDeck, shuffled, type Card } from './cards.ts';

export type Side = 'ai' | 'player';
export type IBLang = 'zh' | 'en';
export type Decision = 'draw' | 'stand' | 'fold';
export type ItemId =
  | 'fog' | 'candle' | 'scratch'
  | 'lighter' | 'whiskey' | 'lottery' | 'magnifier'
  | 'glue' | 'hat' | 'goldchip';

export interface ItemDef {
  id: ItemId;
  name: string;
  /** 英文部署使用的道具名(引擎日志/模型状态/面板共用)。 */
  nameEn: string;
  price: number;
  /** 效果的一句话说明(工具/面板/规则书复用)。 */
  effect: string;
}

/** 10 件道具,三档价格。顺序即随机池顺序。 */
export const ITEM_DEFS: readonly ItemDef[] = [
  { id: 'fog', name: '迷雾', nameEn: 'Fog', price: 20, effect: '把本次抽到的牌盖成暗牌(只有自己能看,对局结束揭开);与胶水同一判定位置。' },
  { id: 'candle', name: '蜡烛', nameEn: 'Candle', price: 20, effect: '下一局底注临时减少 10(可叠加)。' },
  { id: 'scratch', name: '刮刮乐', nameEn: 'Scratch Card', price: 20, effect: '随机获得 0/10/20/30/40/50 筹码。' },
  { id: 'lighter', name: '打火机', nameEn: 'Lighter', price: 40, effect: '自身手中一张牌点数 +1;对 10 及以上无效但仍消耗。' },
  { id: 'whiskey', name: '威士忌', nameEn: 'Whiskey', price: 40, effect: '自身手中一张牌点数 -1;对 10 以上的牌(J/Q/K)无效,10 可减成 9。' },
  { id: 'lottery', name: '大乐透', nameEn: 'Lottery', price: 40, effect: '随机获得 0/10/…/100 筹码。' },
  { id: 'magnifier', name: '放大镜', nameEn: 'Magnifier', price: 40, effect: '查看对方一张暗牌(结果只对自己可见,永不公开)。' },
  { id: 'glue', name: '胶水', nameEn: 'Glue', price: 80, effect: '本次抽牌重抽两张,自选一张保留。' },
  { id: 'hat', name: '魔术帽', nameEn: 'Magic Hat', price: 80, effect: '自己一张手牌与对方任意一张调换;改造跟着牌走,换过来的牌能看见牌面(暗牌互换=互相亮底),按所选位置交换。' },
  { id: 'goldchip', name: '黄金筹码', nameEn: 'Gold Chip', price: 80, effect: '本回合庄家必须加注≥100;自己为庄则加注=100+加注量,自己为闲则无视本次跟注。' },
];

export function itemDef(id: ItemId): ItemDef {
  return ITEM_DEFS.find((d) => d.id === id)!;
}

/** 按部署语言取道具显示名;未知语言回退中文。 */
export function itemName(id: ItemId, lang: IBLang = 'zh'): string {
  const def = itemDef(id);
  return lang === 'en' ? def.nameEn : def.name;
}

/** 一张牌:rank/suit 同 cards.ts;value 为道具改造后的代表点数(未改造为 undefined);hidden 为对对方隐藏。 */
export interface IBCard extends Card {
  value?: number;
  hidden?: boolean;
}

export interface ItemUse {
  item: ItemId;
  /** 打火机/威士忌:改造自己哪张牌(索引)。 */
  cardIndex?: number;
  /** 魔术帽:自己的牌索引 / 对方的牌索引。 */
  ownIndex?: number;
  targetIndex?: number;
}

export interface IBSeat {
  chips: number;
  cards: IBCard[];
  items: ItemId[];
  /** 本周期密封提交(decide / item 两阶段复用,推进后清空)。 */
  commitDecision?: Decision;
  commitItems?: ItemUse[];
  /** 挂起:下次抽牌变暗(迷雾);本周期黄金筹码标记。 */
  fogPending: number;
  goldchip: boolean;
}

export interface IBOffer { item: ItemId; price: number }

export interface IBResult {
  /** 本局结算事务 ID；旧存档记录没有此字段。 */
  settlementId?: string;
  at: string;
  round: number;
  banker: Side;
  winner: Side | 'carry' | null;
  reason: string;
  pot: number;
  aiTotal: number;
  playerTotal: number;
  aiCards: string[];
  playerCards: string[];
  /** 公开道具流水(只写"谁用了什么",不写看到的内容)。 */
  itemLog: string[];
  /** 本局 AI 的胜率自估(0–1)与实际结果(赢 1 / 滚存平 0.5 / 输 0);没填自估时缺省。 */
  estimate?: { predicted: number; actual: number };
}

export type IBPhase = 'shop' | 'decide' | 'item' | 'glue' | 'raise' | 'call' | 'over' | 'matchOver';

export interface ItemBlackjackState {
  round: number;
  phase: IBPhase;
  banker: Side;
  /** 本局每人底注(10×round − 蜡烛减免)。 */
  baseBet: number;
  /** 注金池(双方投入 + 加注 + 滚存)。 */
  pot: number;
  /** 双爆滚存,下一局带入。 */
  carryOver: number;
  /** 下一局底注累计减免(蜡烛)。 */
  nextRoundBaseDelta: number;
  shoe: IBCard[];
  ai: IBSeat;
  player: IBSeat;
  /** 在售三张(第 2 局起)。 */
  offers: IBOffer[];
  /** 商店阶段各方是否已完成购买/跳过(双方完成或售空才进 decide)。 */
  shopDone: Record<Side, boolean>;
  /** 胶水候选牌(按 side;本周期抽的最后一张将被替换)。 */
  glueChoice: Record<Side, IBCard[]>;
  gluePicked: Record<Side, boolean>;
  /** 加注环节状态。 */
  raise: {
    raiser: Side | null;
    amount: number;
    bankerPassed: boolean;
    allIn: boolean;
    /** 黄金筹码:本回合谁用过(庄家使用→其加注=100+声明额;闲家使用→庄家仍被强制、闲家可豁免跟注)。 */
    goldBanker: boolean;
    goldIdler: boolean;
    /** 黄金筹码:闲家本回合可无视跟注。 */
    exemptSide: Side | null;
  };
  /** 本周期各方是否抽过牌(胶水只作用于本人抽的那张)。 */
  drewBy: Record<Side, boolean>;
  /** 上一周期双方的决策(双停判定用)。 */
  lastDecisions: Record<Side, Decision | null>;
  revealed: boolean;
  lastResult: IBResult | null;
  history: IBResult[];
  /** 私有回执:放大镜看到的内容、改造点数变化,按 side 隔离,永不进公开快照。 */
  privateReceipts: Record<Side, string[]>;
  /** 公开道具流水(结算时并入历史)。 */
  publicLog: string[];
  /** 引擎日志语言(随部署语言;旧存档缺省按中文)。 */
  lang?: IBLang;
  /** 本局 AI 最近一次填的胜率自估(0–1);没填缺省,结算消费后清空(旧档无此键)。 */
  pendingEstimate?: number;
  /** 整场胜率自估累计(旧档无此键,按 0 起算)。 */
  estimateStats?: { samples: number; predictedSum: number; actualSum: number };
}

interface IBLogText {
  sideName(side: Side): string;
  roundStart(banker: Side): string;
  nextRoundShort(loser: Side): string;
  buy(who: Side, price: number, names: string): string;
  discard(who: Side, name: string): string;
  fold(who: Side): string;
  doubleFold(): string;
  useItems(who: Side, names: string): string;
  idlerItemsVoid(who: Side): string;
  fogHidden(who: Side): string;
  fogNoDraw(who: Side): string;
  modified(who: Side, cardNo: number): string;
  modifyInvalid(who: Side, item: string): string;
  magnifierUsed(who: Side): string;
  magnifierNoHidden(who: Side): string;
  magnifierTargetNotHidden(who: Side): string;
  glueNoCard(who: Side): string;
  hatSwap(who: Side): string;
  goldchip(who: Side): string;
  gluePicked(who: Side): string;
  bothBustCarry(): string;
  bust(who: Side): string;
  raiseGoldExhausted(): string;
  bankerPass(): string;
  raise(who: Side, amount: number, allIn: boolean): string;
  goldExempt(who: Side): string;
  callFold(who: Side): string;
  callAllIn(who: Side): string;
  call(who: Side, amount: number): string;
  matchDraw(): string;
  matchOver(who: Side): string;
  privateModify(name: string, cardNo: number, before: number, after: number): string;
  privateMagnifier(cardText: string, value: number): string;
  privateMagnifierFaceUp(cardNo: number): string;
  reasonCannotPost(): string;
  reasonFold(): string;
  reasonBust(): string;
  reasonBothBust(): string;
  reasonTieBankerLoses(): string;
  reasonHigherTotal(): string;
  reasonNoCall(): string;
}

const ZH_LOG: IBLogText = {
  sideName: (side) => (side === 'ai' ? 'AI' : '玩家'),
  roundStart: (banker) => `第 1 局开始,${banker === 'ai' ? 'AI' : '玩家'}坐庄;双方各免费获得 1 件道具。`,
  nextRoundShort: (loser) => `${loser === 'ai' ? 'AI' : '玩家'}入池筹码不足,判负。`,
  buy: (who, price, names) => `${who === 'ai' ? 'AI' : '玩家'}花 ${price} 筹码买了 ${names}。`,
  discard: (who, name) => `${who === 'ai' ? 'AI' : '玩家'}弃掉了 ${name}。`,
  fold: (who) => `${who === 'ai' ? 'AI' : '玩家'}弃牌,对方直接拿下注金池(本周期不开牌、不用道具)。`,
  doubleFold: () => '双方都弃牌,按庄家判负规则,注金池归闲家。',
  useItems: (who, names) => `${who === 'ai' ? 'AI' : '玩家'}使用了:${names}。`,
  idlerItemsVoid: (who) => `${who === 'ai' ? 'AI' : '玩家'}的道具因庄家道具令其爆牌而失效(道具照样消耗)。`,
  fogHidden: (who) => `${who === 'ai' ? 'AI' : '玩家'}用迷雾盖住了本次抽到的牌(内容未公开)。`,
  fogNoDraw: (who) => `${who === 'ai' ? 'AI' : '玩家'}用了迷雾,但本周期没有新抽的牌。`,
  modified: (who, cardNo) => `${who === 'ai' ? 'AI' : '玩家'}改造了第 ${cardNo} 张牌的点数。`,
  modifyInvalid: (who, item) => `${who === 'ai' ? 'AI' : '玩家'}的${item}对目标牌无效(道具已消耗)。`,
  magnifierUsed: (who) => `${who === 'ai' ? 'AI' : '玩家'}用放大镜窥探了对方的暗牌(看到的内容未公开)。`,
  magnifierNoHidden: (who) => `${who === 'ai' ? 'AI' : '玩家'}用了放大镜,但对方没有暗牌。`,
  magnifierTargetNotHidden: (who) => `${who === 'ai' ? 'AI' : '玩家'}用了放大镜,但所选目标不是暗牌(道具已消耗)。`,
  glueNoCard: (who) => `${who === 'ai' ? 'AI' : '玩家'}用了胶水,但本周期没有可重抽的牌(道具已消耗)。`,
  hatSwap: (who) => `${who === 'ai' ? 'AI' : '玩家'}用魔术帽按位置调换了一张手牌,两张牌的牌面都亮了出来。`,
  goldchip: (who) => `${who === 'ai' ? 'AI' : '玩家'}激活了黄金筹码:本回合庄家必须加注≥100。`,
  gluePicked: (who) => `${who === 'ai' ? 'AI' : '玩家'}用胶水重抽后选定了一张牌。`,
  bothBustCarry: () => '双方同时爆牌,注金池滚存下一局。',
  bust: (who) => `${who === 'ai' ? 'AI' : '玩家'}爆牌,对方拿下注金池。`,
  raiseGoldExhausted: () => '庄家筹码见底,黄金筹码强制解除(视为放弃加注)。',
  bankerPass: () => '庄家放弃加注,选择权交给闲家。',
  raise: (who, amount, allIn) => `${who === 'ai' ? 'AI' : '玩家'}加注 ${amount}${allIn ? '(全押)' : ''}。`,
  goldExempt: (who) => `${who === 'ai' ? 'AI' : '玩家'}激活黄金筹码豁免,无视本次跟注。`,
  callFold: (who) => `${who === 'ai' ? 'AI' : '玩家'}选择不跟,注金池归加注方。`,
  callAllIn: (who) => `${who === 'ai' ? 'AI' : '玩家'}筹码不足,全部押上(all-in),本周期加注锁定。`,
  call: (who, amount) => `${who === 'ai' ? 'AI' : '玩家'}跟注 ${amount}。`,
  matchDraw: () => '双方筹码清零,平局收场。',
  matchOver: (who) => `${who === 'ai' ? 'AI' : '玩家'}筹码清零,整场结束。`,
  privateModify: (name, cardNo, before, after) => `${name}生效：你的第 ${cardNo} 张牌点数 ${before} → ${after}`,
  privateMagnifier: (cardText, value) => `放大镜:你看到对方一张暗牌是 ${cardText}(代表点数 ${value})。`,
  privateMagnifierFaceUp: (cardNo) => `放大镜:对方第 ${cardNo} 张牌不是暗牌,未看到任何暗牌。`,
  reasonCannotPost: () => '入池筹码不足',
  reasonFold: () => '对方弃牌',
  reasonBust: () => '对方爆牌',
  reasonBothBust: () => '双方爆牌滚存',
  reasonTieBankerLoses: () => '同点庄家判负',
  reasonHigherTotal: () => '点数更高',
  reasonNoCall: () => '对方不跟注',
};

const EN_LOG: IBLogText = {
  sideName: (side) => (side === 'ai' ? 'AI' : 'Player'),
  roundStart: (banker) => `Round 1 begins; ${banker === 'ai' ? 'AI' : 'Player'} is the banker; both sides receive 1 free item.`,
  nextRoundShort: (loser) => `${loser === 'ai' ? 'AI' : 'Player'} cannot post the base bet and loses.`,
  buy: (who, price, names) => `${who === 'ai' ? 'AI' : 'Player'} bought ${names} for ${price} chips.`,
  discard: (who, name) => `${who === 'ai' ? 'AI' : 'Player'} discarded ${name}.`,
  fold: (who) => `${who === 'ai' ? 'AI' : 'Player'} folded; the opponent takes the pot (no reveal, no items this cycle).`,
  doubleFold: () => 'Both sides folded; by the banker-loses rule the pot goes to the non-banker.',
  useItems: (who, names) => `${who === 'ai' ? 'AI' : 'Player'} used: ${names}.`,
  idlerItemsVoid: (who) => `${who === 'ai' ? 'AI' : 'Player'}'s items are void because the banker's items busted them (items are still consumed).`,
  fogHidden: (who) => `${who === 'ai' ? 'AI' : 'Player'} used Fog to hide the card drawn this cycle (contents private).`,
  fogNoDraw: (who) => `${who === 'ai' ? 'AI' : 'Player'} used Fog, but no card was drawn this cycle.`,
  modified: (who, cardNo) => `${who === 'ai' ? 'AI' : 'Player'} modified the value of card #${cardNo}.`,
  modifyInvalid: (who, item) => `${who === 'ai' ? 'AI' : 'Player'}'s ${item} had no effect on the target (item consumed).`,
  magnifierUsed: (who) => `${who === 'ai' ? 'AI' : 'Player'} used the Magnifier on an opponent's hidden card (result private).`,
  magnifierNoHidden: (who) => `${who === 'ai' ? 'AI' : 'Player'} used the Magnifier, but the opponent had no hidden card.`,
  magnifierTargetNotHidden: (who) => `${who === 'ai' ? 'AI' : 'Player'} used the Magnifier, but the target was not a hidden card (item consumed).`,
  glueNoCard: (who) => `${who === 'ai' ? 'AI' : 'Player'} used Glue, but there was no card drawn this cycle to redraw (item consumed).`,
  hatSwap: (who) => `${who === 'ai' ? 'AI' : 'Player'} used the Magic Hat to swap a card by position; both cards are now face up.`,
  goldchip: (who) => `${who === 'ai' ? 'AI' : 'Player'} activated Gold Chip: the banker must raise at least 100 this round.`,
  gluePicked: (who) => `${who === 'ai' ? 'AI' : 'Player'} picked one redrawn card after using Glue.`,
  bothBustCarry: () => 'Both sides bust; the pot carries to the next round.',
  bust: (who) => `${who === 'ai' ? 'AI' : 'Player'} busted; the opponent takes the pot.`,
  raiseGoldExhausted: () => 'The banker is out of chips; the Gold Chip force is lifted (treated as passing the raise).',
  bankerPass: () => 'The banker passed the raise; the choice goes to the non-banker.',
  raise: (who, amount, allIn) => `${who === 'ai' ? 'AI' : 'Player'} raised ${amount}${allIn ? ' (all-in)' : ''}.`,
  goldExempt: (who) => `${who === 'ai' ? 'AI' : 'Player'} used the Gold Chip exemption and ignores the call.`,
  callFold: (who) => `${who === 'ai' ? 'AI' : 'Player'} declined to call; the pot goes to the raiser.`,
  callAllIn: (who) => `${who === 'ai' ? 'AI' : 'Player'} is short and goes all-in; betting is locked this cycle.`,
  call: (who, amount) => `${who === 'ai' ? 'AI' : 'Player'} called ${amount}.`,
  matchDraw: () => 'Both sides are out of chips; the match ends in a draw.',
  matchOver: (who) => `${who === 'ai' ? 'AI' : 'Player'} is out of chips; the match ends.`,
  privateModify: (name, cardNo, before, after) => `${name} applied: your card #${cardNo} value ${before} → ${after}`,
  privateMagnifier: (cardText, value) => `Magnifier: one of the opponent's hidden cards is ${cardText} (value ${value}).`,
  privateMagnifierFaceUp: (cardNo) => `Magnifier: opponent card #${cardNo} is not face down; no hidden card was revealed.`,
  reasonCannotPost: () => 'short on the base bet',
  reasonFold: () => 'opponent folded',
  reasonBust: () => 'opponent bust',
  reasonBothBust: () => 'both bust, carry',
  reasonTieBankerLoses: () => 'tie: banker loses',
  reasonHigherTotal: () => 'higher total',
  reasonNoCall: () => 'opponent did not call',
};

const logText = (state: ItemBlackjackState): IBLogText => (state.lang === 'en' ? EN_LOG : ZH_LOG);
const langOf = (state: ItemBlackjackState): IBLang => (state.lang === 'en' ? 'en' : 'zh');

// ── 计点 ──────────────────────────────────────────────────────────────

/** 一张牌的代表点数:改造牌用 value(固定、不再是 A、不软手);否则按 21 点常规。 */
export function ibCardPoints(card: IBCard): number {
  if (card.value !== undefined) return card.value;
  if (card.rank === 1) return 1;
  return card.rank > 10 ? 10 : card.rank;
}

export interface IBHandValue { total: number; soft: boolean; bust: boolean }

export function ibHandValue(cards: readonly IBCard[]): IBHandValue {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    if (c.value !== undefined) total += c.value;
    else if (c.rank === 1) { total += 1; aces++; }
    else total += c.rank > 10 ? 10 : c.rank;
  }
  let soft = false;
  if (aces > 0 && total + 10 <= 21) { total += 10; soft = true; }
  return { total, soft, bust: total > 21 };
}

/** 牌是否可被点数改造(未被改造过)。
 *  打火机「对 10 及以上无效」→ 仅 rank 1–9;
 *  威士忌「对 10 以上无效」→ rank 1–10(10 可减成 9),J/Q/K(rank 11–13)无效。 */
export function ibModifiable(card: IBCard, item: 'lighter' | 'whiskey'): boolean {
  return card.value === undefined && card.rank >= 1 && card.rank <= (item === 'lighter' ? 9 : 10);
}

/** 再抽一张会爆牌的概率(0–1):按牌靴剩余逐张试算;牌靴已空则按整副新牌(与 draw 的重洗一致)。 */
export function ibBustChance(state: ItemBlackjackState, side: Side): number {
  const cards = state[side].cards;
  if (!cards.length || ibHandValue(cards).bust) return cards.length ? 1 : 0;
  const pool = state.shoe.length ? state.shoe : freshDeck();
  let bust = 0;
  for (const card of pool) if (ibHandValue([...cards, card]).bust) bust++;
  return bust / pool.length;
}

// ── 工具 ──────────────────────────────────────────────────────────────

const other = (s: Side): Side => (s === 'ai' ? 'player' : 'ai');

function randomItem(rng: () => number): ItemId {
  return ITEM_DEFS[Math.floor(rng() * ITEM_DEFS.length)]!.id;
}

function lotteryValue(rng: () => number, max: number): number {
  return Math.floor(rng() * (max / 10 + 1)) * 10;
}

function logPublic(state: ItemBlackjackState, line: string): void {
  state.publicLog.push(line);
}

function logPrivate(state: ItemBlackjackState, side: Side, line: string): void {
  state.privateReceipts[side].push(line);
}

// ── 建场 / 开局 ───────────────────────────────────────────────────────

function newSeat(chips: number): IBSeat {
  return { chips, cards: [], items: [], fogPending: 0, goldchip: false };
}

/** 新开一场(整场):第 1 局、随机庄闲、各自发 1 明 1 暗、首局各免费 1 件道具。 */
export function ibNewState(startChips: number, rng: () => number, now = new Date().toISOString(), lang: IBLang = 'zh'): ItemBlackjackState {
  const state: ItemBlackjackState = {
    round: 1,
    phase: 'decide',
    banker: rng() < 0.5 ? 'ai' : 'player',
    baseBet: 10,
    pot: 0,
    carryOver: 0,
    nextRoundBaseDelta: 0,
    shoe: shuffled(freshDeck(), rng),
    ai: newSeat(startChips),
    player: newSeat(startChips),
    offers: [],
    shopDone: { ai: false, player: false },
    glueChoice: { ai: [], player: [] },
    gluePicked: { ai: false, player: false },
    raise: { raiser: null, amount: 0, bankerPassed: false, allIn: false, goldBanker: false, goldIdler: false, exemptSide: null },
    drewBy: { ai: false, player: false },
    lastDecisions: { ai: null, player: null },
    revealed: false,
    lastResult: null,
    history: [],
    privateReceipts: { ai: [], player: [] },
    publicLog: [],
    lang,
  };
  // 第 1 局入池 10×1(首局按 10;后续 ibNextRound 递增)。
  for (const side of ['ai', 'player'] as const) {
    state[side].chips -= state.baseBet;
    state.pot += state.baseBet;
  }
  dealInitial(state, rng);
  // 首局免费各 1 件(公开陈列由快照层展示 items)。
  state.ai.items.push(randomItem(rng));
  state.player.items.push(randomItem(rng));
  logPublic(state, logText(state).roundStart(state.banker));
  return state;
}

function draw(state: ItemBlackjackState, rng: () => number): IBCard {
  if (!state.shoe.length) state.shoe = shuffled(freshDeck(), rng);
  return state.shoe.pop()!;
}

function dealInitial(state: ItemBlackjackState, rng: () => number): void {
  for (const side of ['ai', 'player'] as const) {
    const up = draw(state, rng);
    const down = draw(state, rng);
    down.hidden = true; // 初始暗牌:对对方隐藏,本人可见,结算揭开
    state[side].cards = [up, down];
    state[side].fogPending = 0;
    state[side].goldchip = false;
    state[side].commitDecision = undefined;
    state[side].commitItems = undefined;
  }
  state.drewBy = { ai: false, player: false };
  state.lastDecisions = { ai: null, player: null };
}

/** 进入下一局:递增注、扣入池、随机庄闲、发牌、刷新在售三张。入池不足直接判负。 */
export function ibNextRound(state: ItemBlackjackState, rng: () => number, now = new Date().toISOString()): ItemBlackjackState | null {
  if (state.phase !== 'over') return null;
  const next = state.round + 1;
  state.round = next;
  state.baseBet = Math.max(0, 10 * next - state.nextRoundBaseDelta);
  state.nextRoundBaseDelta = 0;
  state.banker = rng() < 0.5 ? 'ai' : 'player';
  state.pot = state.carryOver;
  state.carryOver = 0;
  state.revealed = false;
  state.publicLog = [];
  state.privateReceipts = { ai: [], player: [] };
  state.glueChoice = { ai: [], player: [] };
  state.gluePicked = { ai: false, player: false };
  state.raise = { raiser: null, amount: 0, bankerPassed: false, allIn: false, goldBanker: false, goldIdler: false, exemptSide: null };

  // 入池不足:单方判负;双方都不足则筹码更少者判负。
  state.phase = 'decide'; // 离开 over,让 finalize 阶段闸放行(新局要么正常进行要么入池判负)
  const aiShort = state.ai.chips < state.baseBet;
  const playerShort = state.player.chips < state.baseBet;
  if (aiShort || playerShort) {
    const loser: Side = aiShort && playerShort
      ? (state.ai.chips <= state.player.chips ? 'ai' : 'player')
      : aiShort ? 'ai' : 'player';
    const winner = other(loser);
    state.pot += state[loser].chips;
    state[loser].chips = 0;
    // 派彩由 finalize 独占：底池（含滚存和败方余款）只发一次。
    state.ai.cards = []; state.player.cards = []; // 新局未发牌:清残留牌面
    state.publicLog = [];
    logPublic(state, logText(state).nextRoundShort(loser));
    finalize(state, winner, logText(state).reasonCannotPost(), rng, now);
    return state;
  }
  for (const side of ['ai', 'player'] as const) {
    state[side].chips -= state.baseBet;
    state.pot += state.baseBet;
  }
  dealInitial(state, rng);
  // 第 2 局起:随机三张在售(可全买),玩家先购买再进入 decide。
  // 洗全池取前三(而非 while 抽去重):固定/退化的 rng 也不会死循环。
  const pool = ITEM_DEFS.map((d) => d.id);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  state.offers = pool.slice(0, 3).map((item) => ({ item, price: itemDef(item).price }));
  state.shopDone = { ai: false, player: false };
  state.phase = 'shop';
  return state;
}

// ── 道具获取 ──────────────────────────────────────────────────────────

const itemIds = new Set<unknown>(ITEM_DEFS.map(({ id }) => id));
const isItemId = (id: unknown): id is ItemId => itemIds.has(id);
const isDecision = (choice: unknown): choice is Decision => choice === 'draw' || choice === 'stand' || choice === 'fold';
const isInteger = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value);

export const IB_ACTIONS = ['shop', 'discard', 'decide', 'use', 'glue', 'raise', 'call', 'next'] as const;
type IBAction = typeof IB_ACTIONS[number];

/** 模型工具和面板共用；不给非法类型补默认值，也不丢弃非法数组成员。 */
export function ibApplyAction(state: ItemBlackjackState, side: Side, action: IBAction, args: Record<string, unknown>, rng: () => number, now: string): string | null {
  switch (action) {
    case 'shop': {
      const { ids = [] } = args;
      if (!Array.isArray(ids) || !Array.from(ids).every(isItemId)) return '购买列表必须由有效的道具 ID 组成。';
      return ids.length ? ibBuy(state, side, ids) : ibSkipShop(state, side);
    }
    case 'discard':
    case 'glue':
      if (!isInteger(args.index)) return '索引必须为整数。';
      return action === 'discard' ? ibDiscard(state, side, args.index) : ibPickGlue(state, side, args.index, rng, now);
    case 'decide':
      if (!isDecision(args.choice)) return '决策要写 draw / stand / fold。';
      return ibCommitDecision(state, side, args.choice, rng, now);
    case 'use': {
      const { uses = [] } = args;
      if (!Array.isArray(uses)) return '道具提交必须是数组。';
      return ibCommitItems(state, side, uses, rng, now);
    }
    case 'raise': {
      const { amount = null } = args;
      if (amount !== null && !isInteger(amount)) return '加注额必须为整数。';
      return ibRaise(state, side, amount, rng, now);
    }
    case 'call':
      if (typeof args.call !== 'boolean') return '请明确选择跟注或不跟。';
      return ibCall(state, side, args.call, rng, now);
    case 'next':
      return side === 'player' && ibNextRound(state, rng, now) ? null : '现在不能进入下一局。';
  }
}

/** 购买在售道具(一次可买 1–3 件 / 全买)。校验通过返回 null,否则错误文案。 */
export function ibBuy(state: ItemBlackjackState, side: Side, ids: ItemId[]): string | null {
  if (state.phase !== 'shop') return '现在不是购买道具的阶段。';
  if (state.shopDone?.[side]) return '你已经完成本局的购买选择。';
  if (!ids.length) return '至少选一件道具。';
  if (ids.length > 3) return '一次最多买三件。';
  const count = new Map<ItemId, number>();
  for (const id of ids) {
    const offer = state.offers.find((o) => o.item === id);
    if (!offer) return `道具 ${id} 不在本次在售列表。`;
    count.set(id, (count.get(id) ?? 0) + 1);
    if (count.get(id)! > 1) return `在售的${itemDef(id).name}只有一张,不能重复购买。`;
  }
  const price = [...count.entries()].reduce((sum, [id, n]) => sum + itemDef(id).price * n, 0);
  if (price > state[side].chips) return `筹码不足,需要 ${price},你只有 ${state[side].chips}。`;
  const after = state[side].items.length + ids.length;
  if (after > 3) return `最多持有 3 件道具(现有 ${state[side].items.length},再买 ${ids.length} 件会超)。先弃掉一件。`;
  state[side].chips -= price;
  state[side].items.push(...ids);
  state.shopDone[side] = true;
  // 买完即移除在售(双方共享三张,先买先得)。
  state.offers = state.offers.filter((o) => !ids.includes(o.item));
  const names = ids.map((id) => itemName(id, langOf(state))).join(langOf(state) === 'en' ? ', ' : '、');
  logPublic(state, logText(state).buy(side, price, names));
  if (!state.offers.length || (state.shopDone.ai && state.shopDone.player)) {
    // 双方都完成或售空即关店;双方完成但仍有剩余时也要清空,避免残留到 decide/下一阶段。
    state.offers = [];
    state.phase = 'decide';
  }
  return null;
}

/** 满手弃一件(公开陈列)。 */
export function ibDiscard(state: ItemBlackjackState, side: Side, index: number): string | null {
  if (!['shop', 'decide', 'item'].includes(state.phase)) return '现在不是可以弃道具的阶段(结算后道具不保留)。';
  if (state.phase === 'shop' && state.shopDone?.[side]) return '你已完成本局的购买选择，不能再弃道具。';
  if (state.phase === 'decide' && state[side].commitDecision !== undefined) return '你已密封提交本周期的决策，不能再弃道具。';
  if (state.phase === 'item' && state[side].commitItems !== undefined) return '已密封提交道具，本周期不能再弃道具。';
  if (!Number.isInteger(index) || index < 0 || index >= state[side].items.length) return `道具索引要在 0–${state[side].items.length - 1} 之间。`;
  const [id] = state[side].items.splice(index, 1);
  logPublic(state, logText(state).discard(side, itemName(id!, langOf(state))));
  return null;
}

/** 跳过购买(可买 0–3 件,也可不买)。 */
export function ibSkipShop(state: ItemBlackjackState, side: Side): string | null {
  if (state.phase !== 'shop') return '现在不是购买道具的阶段。';
  if (state.shopDone?.[side]) return '你已经完成本局的购买选择。';
  (state.shopDone ??= { ai: false, player: false })[side] = true;
  if (state.shopDone.ai && state.shopDone.player) {
    state.offers = [];
    state.phase = 'decide';
  }
  return null;
}

// ── 决策周期 ──────────────────────────────────────────────────────────

/** 密封提交「抽/停/弃」。收齐双方后推进。 */
export function ibCommitDecision(state: ItemBlackjackState, side: Side, decision: Decision, rng: () => number, now = new Date().toISOString()): string | null {
  if (state.phase !== 'decide') return '现在不是提交决策的阶段。';
  if (state[side].commitDecision !== undefined) return '你已密封提交本周期的决策。';
  if (!isDecision(decision)) return '决策要写 draw / stand / fold。';
  state[side].commitDecision = decision;
  if (!state.ai.commitDecision || !state.player.commitDecision) return null;
  const a = state.ai.commitDecision;
  const p = state.player.commitDecision;
  state.lastDecisions = { ai: a, player: p };
  state.ai.commitDecision = undefined;
  state.player.commitDecision = undefined;

  // 弃牌优先级最高:不开牌、不用道具,池归对方。
  if (a === 'fold' || p === 'fold') {
    const aFold = a === 'fold';
    const pFold = p === 'fold';
    // 双方都弃:按同点庄家判负的精神,池归闲家。
    const winner: Side = aFold && pFold
      ? (state.banker === 'ai' ? 'player' : 'ai')
      : aFold ? 'player' : 'ai';
    logPublic(state, aFold && pFold
      ? logText(state).doubleFold()
      : logText(state).fold(aFold ? 'ai' : 'player'));
    finalize(state, winner, logText(state).reasonFold(), rng, now, false); // 裁决:弃牌局=双方都没开牌,暗牌不揭
    return null;
  }

  // 抽牌子阶段:抽的牌默认公开;挂起的迷雾让它对对方隐藏。
  state.drewBy = { ai: false, player: false };
  for (const s of ['ai', 'player'] as const) {
    if ((s === 'ai' ? a : p) !== 'draw') continue;
    const card = draw(state, rng);
    if (state[s].fogPending > 0) { card.hidden = true; state[s].fogPending--; }
    state[s].cards.push(card);
    state.drewBy[s] = true;
  }
  state.phase = 'item';
  return null;
}

/** 密封提交本周期道具使用(0–2 件)。收齐双方后判定。 */
export function ibCommitItems(state: ItemBlackjackState, side: Side, uses: ItemUse[], rng: () => number, now = new Date().toISOString()): string | null {
  if (state.phase !== 'item') return '现在不是使用道具的阶段。';
  if (state[side].commitItems !== undefined) return '你已密封提交本周期的道具。';
  if (uses.length > 2) return '每个周期最多使用 2 件道具。';
  const need = new Map<ItemId, number>();
  for (const u of uses) {
    if (!u || typeof u !== 'object' || Array.isArray(u) || !isItemId(u.item)) return '道具提交包含无效的道具。';
    if ([u.cardIndex, u.ownIndex, u.targetIndex].some((index) => index !== undefined && (!isInteger(index) || index < 0))) {
      return '手牌索引必须为非负整数。';
    }
    need.set(u.item, (need.get(u.item) ?? 0) + 1);
  }
  for (const [id, c] of need) {
    const held = state[side].items.filter((x) => x === id).length;
    if (!held) return `你没有 ${itemDef(id).name}。`;
    if (c > held) return `你的${itemDef(id).name}只有 ${held} 件,用不了 ${c} 次。`;
  }
  // 需选牌的道具在提交时校验索引(对方换牌不改张数,位置索引提交后仍有效)。
  for (const u of uses) {
    if ((u.item === 'lighter' || u.item === 'whiskey') && (u.cardIndex === undefined
      || !Number.isInteger(u.cardIndex) || u.cardIndex < 0 || u.cardIndex >= state[side].cards.length)) {
      return `打火机/威士忌要指定自己的手牌索引(0–${state[side].cards.length - 1})。`;
    }
    if (u.item === 'hat' && (u.ownIndex === undefined || !Number.isInteger(u.ownIndex)
      || u.ownIndex < 0 || u.ownIndex >= state[side].cards.length)) {
      return `魔术帽要指定自己的手牌索引(0–${state[side].cards.length - 1})。`;
    }
    if ((u.item === 'hat' || u.item === 'magnifier') && (u.targetIndex === undefined || !Number.isInteger(u.targetIndex)
      || u.targetIndex < 0 || u.targetIndex >= state[other(side)].cards.length)) {
      return `目标牌位置要在对方的 0–${state[other(side)].cards.length - 1} 之间。`;
    }
  }
  state[side].commitItems = uses.map(({ item, cardIndex, ownIndex, targetIndex }) => ({ item, cardIndex, ownIndex, targetIndex }));
  if (!state.ai.commitItems || !state.player.commitItems) return null;
  const aiUses = state.ai.commitItems ?? [];
  const pUses = state.player.commitItems ?? [];
  state.ai.commitItems = undefined;
  state.player.commitItems = undefined;

  // 先公开"用了什么"(判定结果里再写具体)。
  const lt = logText(state);
  for (const [s, uses] of [['ai', aiUses], ['player', pUses]] as const) {
    if (uses.length) logPublic(state, lt.useItems(s, uses.map((u) => itemName(u.item, langOf(state))).join(langOf(state) === 'en' ? ', ' : '、')));
  }

  // 庄家优先判定:先庄家全部道具 → 再闲家道具。若庄家道具把闲家从「未爆」打成「爆牌」,
  // 闲家道具照常消耗但无效;闲家若在庄家道具前就已爆牌(例如自己抽爆),仍可用道具自救。
  const bankerSide = state.banker;
  const idlerSide = other(bankerSide);
  const bankerUses = bankerSide === 'ai' ? aiUses : pUses;
  const idlerUses = idlerSide === 'ai' ? aiUses : pUses;
  const idlerBustBefore = ibHandValue(state[idlerSide].cards).bust;
  const order: Array<[Side, ItemUse[]]> = [[bankerSide, bankerUses], [idlerSide, idlerUses]];
  let glueUsed = false;
  for (let i = 0; i < order.length; i++) {
    const [s, uses] = order[i]!;
    if (i === 1 && !idlerBustBefore && ibHandValue(state[idlerSide].cards).bust) {
      // 庄家道具已把闲家打成爆牌 → 闲家道具消耗但无效(不执行效果)。
      if (uses.length) logPublic(state, lt.idlerItemsVoid(s));
      for (const u of uses) consume(state, s, u.item);
      continue;
    }
    for (const u of uses) {
      const needsGlue = applyItem(state, s, u, rng);
      if (needsGlue) glueUsed = true;
      consume(state, s, u.item);
    }
  }

  if (glueUsed) {
    // 胶水选择是决策点:双方都走各自通道(AI 走 itemb.turn 事件 + casino_itemb 工具,兜底代打选大点)。
    state.phase = 'glue';
    return null;
  }
  advanceToReveal(state, rng, now);
  return null;
}

function consume(state: ItemBlackjackState, side: Side, id: ItemId): void {
  const idx = state[side].items.indexOf(id);
  if (idx >= 0) state[side].items.splice(idx, 1);
}

/** 施放一件道具;返回 true 表示需要进入胶水选择阶段。 */
function applyItem(state: ItemBlackjackState, side: Side, u: ItemUse, rng: () => number): boolean {
  const me = state[side];
  const opp = state[other(side)];
  const lt = logText(state);
  const label = itemName(u.item, langOf(state));
  switch (u.item) {
    case 'scratch':
      me.chips += lotteryValue(rng, 50);
      return false;
    case 'lottery':
      me.chips += lotteryValue(rng, 100);
      return false;
    case 'candle':
      state.nextRoundBaseDelta += 10;
      return false;
    case 'fog': {
      // 与胶水同一判定位置:在道具阶段直接把本次抽到的牌盖成暗牌(只有自己能看,结算揭开)。
      if (state.drewBy[side] && me.cards.length) {
        const last = me.cards.length - 1;
        me.cards[last]!.hidden = true;
        logPublic(state, lt.fogHidden(side));
      } else {
        logPublic(state, lt.fogNoDraw(side));
      }
      return false;
    }
    case 'lighter':
    case 'whiskey': {
      const idx = u.cardIndex ?? 0;
      const card = me.cards[idx];
      if (card && ibModifiable(card, u.item)) {
        const before = ibCardPoints(card);
        card.value = before + (u.item === 'lighter' ? 1 : -1);
        logPrivate(state, side, lt.privateModify(label, idx + 1, before, card.value));
        logPublic(state, lt.modified(side, idx + 1));
      } else {
        logPublic(state, lt.modifyInvalid(side, label));
      }
      return false;
    }
    case 'magnifier': {
      const hidden = opp.cards.filter((c) => c.hidden);
      if (!hidden.length) {
        logPublic(state, lt.magnifierNoHidden(side));
      } else {
        const picked = u.targetIndex !== undefined ? opp.cards[u.targetIndex] : undefined;
        if (picked?.hidden) {
          logPrivate(state, side, lt.privateMagnifier(formatCard(picked), ibCardPoints(picked)));
          logPublic(state, lt.magnifierUsed(side));
        } else {
          // 所选目标不是暗牌:不再偷偷改看另一张暗牌;道具照常消耗但无效。
          logPrivate(state, side, lt.privateMagnifierFaceUp((u.targetIndex ?? 0) + 1));
          logPublic(state, lt.magnifierTargetNotHidden(side));
        }
      }
      return false;
    }
    case 'glue': {
      // 本周期抽到的最后一张牌将被二选一替换;预抽两张候选。
      const last = me.cards.length - 1;
      if (!state.drewBy[side] || last < 2) {
        logPublic(state, lt.glueNoCard(side));
        return false;
      }
      state.glueChoice[side] = [draw(state, rng), draw(state, rng)];
      state.gluePicked[side] = false;
      return true;
    }
    case 'hat': {
      const oi = u.ownIndex ?? 0;
      const ti = u.targetIndex ?? 0;
      const mine = me.cards[oi];
      const theirs = opp.cards[ti];
      if (mine && theirs) {
        // 按"位置"交换:双方同一判定轮次里,即使对方先换过牌,也仍按提交时的两个位置取当前牌。
        // 点数改造跟着牌走(rank/suit/value 一起搬),换过来的牌新主人能看见牌面 → 两张牌都揭开。
        const mr = mine.rank, ms = mine.suit, mv = mine.value;
        mine.rank = theirs.rank; mine.suit = theirs.suit; mine.value = theirs.value;
        theirs.rank = mr; theirs.suit = ms; theirs.value = mv;
        mine.hidden = false;
        theirs.hidden = false;
        logPublic(state, lt.hatSwap(side));
      }
      return false;
    }
    case 'goldchip':
      // 无论谁使用:庄家本回合必须加注≥100(筹码不足则全押);庄家自己用→加注=100+声明额;闲家用→闲家可无视本次跟注。双方同用则两效叠加。
      if (side === state.banker) state.raise.goldBanker = true;
      else state.raise.goldIdler = true;
      if (side !== state.banker) state.raise.exemptSide = side;
      logPublic(state, lt.goldchip(side));
      return false;
  }
}

/** 胶水二选一;所有候选都选完后推进到揭示+判定(修卡死:此前无人推进)。 */
export function ibPickGlue(state: ItemBlackjackState, side: Side, index: number, rng: () => number, now = new Date().toISOString()): string | null {
  if (state.phase !== 'glue') return '现在不是胶水选择阶段。';
  const choices = state.glueChoice[side];
  if (!choices.length) return '你没有待选的胶水牌。';
  if (!Number.isInteger(index) || index < 0 || index >= choices.length) return `选择索引要在 0–${choices.length - 1} 之间。`;
  const picked = choices[index]!;
  const last = state[side].cards.length - 1;
  state[side].cards[last] = { ...picked, hidden: state[side].cards[last]!.hidden };
  state.gluePicked[side] = true;
  state.glueChoice[side] = [];
  logPublic(state, logText(state).gluePicked(side));
  if (!state.glueChoice.ai.length && !state.glueChoice.player.length) advanceToReveal(state, rng, now);
  return null;
}

export function autoPickGlue(state: ItemBlackjackState, side: Side, rng: () => number, now = new Date().toISOString()): void {
  const choices = state.glueChoice[side];
  if (!choices.length) return;
  let best = 0;
  for (let i = 1; i < choices.length; i++) {
    if (ibCardPoints(choices[i]!) > ibCardPoints(choices[best]!)) best = i;
  }
  const err = ibPickGlue(state, side, best, rng, now);
  if (err) throw new Error(err);
}

function advanceToReveal(state: ItemBlackjackState, rng: () => number, now: string): void {
  state.glueChoice = { ai: [], player: [] };
  const aiBust = ibHandValue(state.ai.cards).bust;
  const playerBust = ibHandValue(state.player.cards).bust;
  if (aiBust || playerBust) {
    state.revealed = true;
    if (aiBust && playerBust) {
      logPublic(state, logText(state).bothBustCarry());
      finalize(state, 'carry', logText(state).reasonBothBust(), rng, now);
      return;
    }
    const bustSide: Side = aiBust ? 'ai' : 'player';
    logPublic(state, logText(state).bust(bustSide));
    finalize(state, other(bustSide), logText(state).reasonBust(), rng, now);
    return;
  }
  // 揭示(明牌 + 本次抽牌,暗牌仍盖着;道具判定已在 item 阶段完成)。
  // 加注环节:庄家先选加注或放弃。
  state.phase = 'raise';
  state.raise = {
    raiser: null, amount: 0, bankerPassed: false, allIn: false,
    goldBanker: state.raise.goldBanker, goldIdler: state.raise.goldIdler, exemptSide: state.raise.exemptSide,
  };
}

// ── 加注 ──────────────────────────────────────────────────────────────

/** 加注上限:2×本局底注,且不超过自己的筹码。 */
export function ibRaiseCap(state: ItemBlackjackState, side: Side): number {
  return Math.min(2 * state.baseBet, state[side].chips);
}

/** 庄家先选加注(amount)或放弃(amount=null)。放弃后轮到闲家。 */
export function ibRaise(state: ItemBlackjackState, side: Side, amount: number | null, rng: () => number, now = new Date().toISOString()): string | null {
  if (state.phase !== 'raise') return '现在不是加注阶段。';
  const gold = state.raise.goldBanker || state.raise.goldIdler;
  const forced = gold && side === state.banker;
  if (side !== state.banker && !state.raise.bankerPassed) return '庄家还没决定加注或放弃。';
  if (side === state.banker && state.raise.bankerPassed) return '庄家已放弃加注，选择权已交给闲家。';
  if (amount === null) {
    if (forced) return '黄金筹码生效:庄家本回合必须加注,不能放弃。';
    if (side === state.banker) {
      state.raise.bankerPassed = true;
      logPublic(state, logText(state).bankerPass());
      return null;
    }
    // 双方都不加注 → 结算判定。
    resolveAfterBetting(state, rng, now);
    return null;
  }
  if (!Number.isSafeInteger(amount) || amount < 10) return '加注额至少 10 筹码。';
  let actual = amount;
  if (forced) {
    // 庄家自己用过 → 100+声明额;仅闲家用过 → 庄家加到不低于 100(取声明额大者)。筹码不足全押,覆盖正常上限。
    actual = state.raise.goldBanker ? 100 + amount : Math.max(100, amount);
    if (actual > state[side].chips) actual = state[side].chips;
    if (actual <= 0) {
      // 庄家筹码见底:强制解除视为放弃(引擎自定防死锁细节)。
      state.raise.goldBanker = false; state.raise.goldIdler = false; state.raise.exemptSide = null;
      state.raise.bankerPassed = true;
      logPublic(state, logText(state).raiseGoldExhausted());
      return null;
    }
  } else if (actual > ibRaiseCap(state, side)) {
    return `加注额要在 10–${ibRaiseCap(state, side)} 之间。`;
  }
  state.raise.raiser = side;
  state.raise.amount = actual;
  state.raise.allIn = actual >= state[side].chips;
  state[side].chips -= actual;
  state.pot += actual;
  logPublic(state, logText(state).raise(side, actual, state.raise.allIn));
  state.phase = 'call';
  // 黄金筹码豁免:闲家持有豁免时,庄家加注后无需闲家再点跟注/不跟,直接按豁免结算继续。
  if (state.raise.exemptSide && state.raise.exemptSide !== side) {
    const exempt = state.raise.exemptSide;
    logPublic(state, logText(state).goldExempt(exempt));
    state.raise.exemptSide = null;
    resolveAfterBetting(state, rng, now);
  }
  return null;
}

/** 被加注方:跟注(true,不够则自动 all-in)/ 不跟(false,池归加注方)。 */
export function ibCall(state: ItemBlackjackState, side: Side, call: boolean, rng: () => number, now = new Date().toISOString()): string | null {
  if (state.phase !== 'call') return '现在不是跟注阶段。';
  if (side === state.raise.raiser) return '加注方不需要跟注。';
  // 黄金筹码:闲家可无视本次跟注(不投筹码,对局继续)。
  if (state.raise.exemptSide === side) {
    logPublic(state, logText(state).goldExempt(side));
    state.raise.exemptSide = null;
    resolveAfterBetting(state, rng, now);
    return null;
  }
  if (!call) {
    const winner = state.raise.raiser!;
    logPublic(state, logText(state).callFold(side));
    finalize(state, winner, logText(state).reasonNoCall(), rng, now);
    return null;
  }
  const need = Math.min(state.raise.amount, state[side].chips);
  state[side].chips -= need;
  state.pot += need;
  if (need < state.raise.amount) {
    state.raise.allIn = true;
    logPublic(state, logText(state).callAllIn(side));
  } else {
    logPublic(state, logText(state).call(side, need));
  }
  resolveAfterBetting(state, rng, now);
  return null;
}

/** 加注结束后:爆牌/双停 → 结算;否则下一决策周期。 */
function resolveAfterBetting(state: ItemBlackjackState, rng: () => number, now: string): void {
  state.raise.raiser = null;
  state.raise.goldBanker = false;
  state.raise.goldIdler = false;
  state.raise.exemptSide = null;
  const aiBust = ibHandValue(state.ai.cards).bust;
  const playerBust = ibHandValue(state.player.cards).bust;
  if (aiBust || playerBust) {
    state.revealed = true;
    const winner: Side | 'carry' = aiBust && playerBust ? 'carry' : aiBust ? 'player' : 'ai';
    finalize(state, winner, winner === 'carry' ? logText(state).reasonBothBust() : logText(state).reasonBust(), rng, now);
    return;
  }
  const bothStand = state.lastDecisions.ai === 'stand' && state.lastDecisions.player === 'stand';
  if (bothStand) {
    state.revealed = true;
    const at = ibHandValue(state.ai.cards).total;
    const pt = ibHandValue(state.player.cards).total;
    // 同点庄家判负。
    const winner: Side = at === pt
      ? (state.banker === 'ai' ? 'player' : 'ai')
      : at > pt ? 'ai' : 'player';
    finalize(state, winner, at === pt ? logText(state).reasonTieBankerLoses() : logText(state).reasonHigherTotal(), rng, now);
    return;
  }
  // 下一决策周期:清空双方提交、保留手牌与道具。
  state.phase = 'decide';
  state.drewBy = { ai: false, player: false };
  state.lastDecisions = { ai: null, player: null };
  state.ai.commitDecision = undefined;
  state.player.commitDecision = undefined;
  state.ai.commitItems = undefined;
  state.player.commitItems = undefined;
}

/** 结算:池归赢家(或滚存)、写历史、判整场结束。 */
function finalize(state: ItemBlackjackState, winner: Side | 'carry', reason: string, _rng: () => number, now: string, revealHoles = true): void {
  if (state.phase === 'over' || state.phase === 'matchOver') return; // 阶段闸:同一局只结算一次
  state.revealed = revealHoles;
  const pot = state.pot;
  if (winner === 'carry') state.carryOver += pot;
  else state[winner].chips += pot;
  state.pot = 0;
  const result: IBResult = {
    at: now,
    round: state.round,
    banker: state.banker,
    winner,
    reason,
    pot,
    aiTotal: revealHoles ? ibHandValue(state.ai.cards).total : ibHandValue(state.ai.cards.filter((c) => !c.hidden)).total,
    playerTotal: revealHoles ? ibHandValue(state.player.cards).total : ibHandValue(state.player.cards.filter((c) => !c.hidden)).total,
    aiCards: state.ai.cards.map((c) => (c.hidden && !revealHoles ? '🂠' : formatCard(c))),
    playerCards: state.player.cards.map((c) => (c.hidden && !revealHoles ? '🂠' : formatCard(c))),
    itemLog: [...state.publicLog],
  };
  state.lastResult = result;
  state.history.unshift(result);
  if (state.history.length > 30) state.history.length = 30;
  state.publicLog = [];
  const matchOver = state.ai.chips <= 0 || state.player.chips <= 0;
  state.phase = matchOver ? 'matchOver' : 'over';
  if (matchOver) {
    const bothZero = state.ai.chips <= 0 && state.player.chips <= 0;
    logPublic(state, bothZero ? logText(state).matchDraw() : logText(state).matchOver(state.ai.chips <= 0 ? 'ai' : 'player'));
  }
}

// ── 视角快照(信息红线) ────────────────────────────────────────────────

export interface IBView {
  round: number;
  phase: IBPhase;
  banker: Side;
  baseBet: number;
  pot: number;
  carryOver: number;
  revealed: boolean;
  aiChips: number;
  playerChips: number;
  /** 指定视角能看到的牌:自己的全亮(含隐藏),对方的隐藏牌以 '🂠' 代替(终局揭开)。 */
  aiCards: Array<{ text: string; total: number | null }>;
  playerCards: Array<{ text: string; total: number | null }>;
  myItems: ItemId[];
  oppItemCount: number;
  /** 对方手上的道具(规则:道具全程公开陈列,只有用不用保密)。 */
  oppItems: ItemId[];
  /** 视角方的合计与软硬、对方明牌合计:模型不擅长心算,由引擎代算。 */
  myTotal: number | null;
  mySoft: boolean;
  oppVisibleTotal: number;
  oppHiddenCount: number;
  offers: IBOffer[];
  glueChoices: IBCard[] | null;
  raise: { raiser: Side | null; amount: number; cap: number; forced: boolean; bankerBonus: boolean };
  lastResult: IBResult | null;
  history: IBResult[];
  publicLog: string[];
  privateReceipts: string[];
  /** 是否轮到该视角提交(决定 UI 是否启用控件)。 */
  waitingFor: 'decide' | 'item' | 'glue' | 'raise' | 'call' | 'shop' | null;
}

/** 生成某方视角。viewer 为 null 时按"公开解说"处理(双方暗牌都不亮)。 */
export function ibView(state: ItemBlackjackState, viewer: Side | null): IBView {
  /** 对视角而言这张牌是否盖着(不是自己的、标了隐藏且尚未揭开)。 */
  const hiddenToViewer = (c: IBCard, side: Side): boolean => viewer !== side && c.hidden === true && !state.revealed;
  const cardsOf = (side: Side) => state[side].cards.map((c) => {
    return hiddenToViewer(c, side)
      ? { text: '🂠', total: null }
      : { text: formatCard(c) + (c.value !== undefined ? `(${c.value})` : ''), total: ibCardPoints(c) };
  });
  const waitingFor = !viewer ? null
    : state.phase === 'shop' ? (!(state.shopDone ?? { ai: true, player: true })[viewer] && state.offers.length ? 'shop' : null)
      : state.phase === 'decide' ? (!state[viewer].commitDecision ? 'decide' : null)
        : state.phase === 'item' ? (!state[viewer].commitItems ? 'item' : null)
          : state.phase === 'glue' ? (!state.gluePicked[viewer] && state.glueChoice[viewer].length ? 'glue' : null)
            : state.phase === 'raise' ? ((viewer === state.banker && !state.raise.bankerPassed) || (viewer !== state.banker && state.raise.bankerPassed) ? 'raise' : null)
              : state.phase === 'call' ? (viewer !== state.raise.raiser ? 'call' : null)
                : null;
  return {
    round: state.round,
    phase: state.phase,
    banker: state.banker,
    baseBet: state.baseBet,
    pot: state.pot,
    carryOver: state.carryOver,
    revealed: state.revealed,
    aiChips: state.ai.chips,
    playerChips: state.player.chips,
    aiCards: cardsOf('ai'),
    playerCards: cardsOf('player'),
    myItems: viewer ? [...state[viewer].items] : [],
    oppItemCount: viewer ? state[other(viewer)].items.length : 0,
    oppItems: viewer ? [...state[other(viewer)].items] : [],
    myTotal: viewer ? ibHandValue(state[viewer].cards).total : null,
    mySoft: viewer ? ibHandValue(state[viewer].cards).soft : false,
    oppVisibleTotal: viewer ? state[other(viewer)].cards.reduce((sum, c) => sum + (hiddenToViewer(c, other(viewer)) ? 0 : ibCardPoints(c)), 0) : 0,
    oppHiddenCount: viewer ? state[other(viewer)].cards.filter((c) => hiddenToViewer(c, other(viewer))).length : 0,
    offers: state.offers.map((o) => ({ ...o })),
    glueChoices: viewer && state.glueChoice[viewer].length ? state.glueChoice[viewer].map((c) => ({ ...c })) : null,
    raise: {
      raiser: state.raise.raiser,
      amount: state.raise.amount,
      cap: viewer ? ibRaiseCap(state, viewer) : 0,
      forced: waitingFor === 'raise' && viewer === state.banker && (state.raise.goldBanker || state.raise.goldIdler),
      bankerBonus: waitingFor === 'raise' && viewer === state.banker && state.raise.goldBanker,
    },
    lastResult: state.lastResult,
    history: state.history.slice(0, 10),
    publicLog: [...state.publicLog],
    privateReceipts: viewer ? [...state.privateReceipts[viewer]] : [],
    waitingFor,
  };
}
