/**
 * 月下牌桌的运行状态、类型与初始化逻辑。
 */
import type { Card } from './cards.ts';
import { formatCard } from './cards.ts';
import type { HanaCard } from './hanafuda.ts';
import type { ItemBlackjackState } from './item-blackjack.ts';
import type { StrategyStep } from './blackjack-coach.ts';
import type { SelfReviewEntry } from './self-review.ts';

/** 庄闲角色(21 点);AI 与玩家各执一个,互为对家。庄家是机械的银行,按固定规则自动打。 */
export type Role = 'dealer' | 'player';

/** 21 点进行到哪一步。 */
export type BlackjackPhase = 'betting' | 'insurance' | 'playerActing';

export type Outcome = 'win' | 'lose' | 'push' | 'blackjack' | 'bust' | 'surrender';

/** 21 点的一手:分牌后会有两手。 */
export interface IdlerHand {
  cards: Card[];
  bet: number;
  doubled: boolean;
  stood: boolean;
  fromSplit: boolean;
  outcome: Outcome | null;
  /** AI 当闲家时本手每步决策的动作与基本策略基准(旧档无此键)。 */
  steps?: StrategyStep[];
}

/** 筹码口袋与战绩(21 点用;抽鬼牌不动它)。 */
export interface SeatState {
  chips: number;
  wins: number;
  losses: number;
  pushes: number;
  net: number;
  bankruptcies: number;
}

export interface HandRecord {
  /** 本手结算事务 ID；旧存档记录没有此字段。 */
  settlementId?: string;
  dealer: 'ai' | 'player';
  round: number;
  bet: number;
  hands: Array<{ cards: string[]; bet: number; outcome: Outcome }>;
  dealerCards: string[];
  insurance: number;
  insuranceWon: boolean;
  delta: number;
  surrendered: boolean;
  at: string;
  /** 本手 AI 闲家的基本策略一致情况(仅 AI 当闲家且有决策时记录;旧档无此键)。 */
  strategy?: { decisions: number; matched: number };
  /** 本手偏离基本策略的步骤(没有偏离时缺省)。 */
  deviations?: StrategyStep[];
  /** 本手每手牌取最后一步的胜率自估与实际结果(赢 1 / 平 0.5 / 输 0);没填自估时缺省。 */
  estimates?: Array<{ predicted: number; actual: number }>;
}

/** 21 点对局状态;null = 桌上没有 21 点对局。 */
export interface BlackjackState {
  phase: BlackjackPhase;
  aiRole: Role;
  round: number;
  bet: number;
  insurance: number;
  insuranceOutcome: 'none' | 'won' | 'lost';
  hands: IdlerHand[];
  activeHand: number;
  dealerCards: Card[];
  holeRevealed: boolean;
  dealerActing: boolean;
  history: HandRecord[];
  /** 本场 AI 闲家累计的基本策略一致情况(旧档无此键,按 0 起算)。 */
  strategyStats?: { decisions: number; matched: number };
  /** 本场 AI 闲家胜率自估累计(旧档无此键,按 0 起算);predictedSum/actualSum 是 0–1 概率之和。 */
  estimateStats?: { samples: number; predictedSum: number; actualSum: number };
}

/** 抽鬼牌对局状态;null = 桌上没有抽鬼牌对局。 */
export interface OldMaidState {
  aiHand: Card[];
  playerHand: Card[];
  /** 已弃掉的对子(每次弃一对追加一项)。 */
  discards: Card[][];
  /** 开局从整副 52 张里藏起的一张;它的同点同伴就是鬼牌。对局中不下发快照,终局才亮。 */
  hiddenCard: Card | null;
  /** 轮到谁抽牌。 */
  turnOwner: 'ai' | 'player';
  /** 局结束:null = 进行中;非空 = 手空者赢,另一方手里剩同点落单的鬼牌。 */
  winner: 'ai' | 'player' | null;
  /** 场次胜场数。 */
  score: { ai: number; player: number };
  /** 「再来一局」的计数(牌动画的 key 用,旧档无此键)。 */
  plays?: number;
  /** 本局 AI 最近一次填的胜率自估(0–1);没填缺省,终局消费后清空(旧档无此键)。 */
  pendingEstimate?: number;
  /** 本场(跨局保留)胜率自估累计(旧档无此键,按 0 起算)。 */
  estimateStats?: { samples: number; predictedSum: number; actualSum: number };
  history: OldMaidRecord[];
}

export interface OldMaidRecord {
  /** 本局结算事务 ID；旧存档记录没有此字段。 */
  settlementId?: string;
  at: string;
  /** 本局抽牌总次数(双方)。 */
  draws: number;
  /** 弃掉的对子数。 */
  discardPairs: number;
  /** 开局藏起来的那张牌(终局亮牌)。 */
  hidden: string;
  winner: 'ai' | 'player';
  /** 本局 AI 的胜率自估(0–1)与实际结果(赢 1 / 输 0);没填自估时缺省。 */
  estimate?: { predicted: number; actual: number };
}

/** 德州扑克进行到哪一步。 */
export type HoldemPhase = 'idle' | 'preflop' | 'flop' | 'turn' | 'river' | 'runout';

/** 德州一人一侧的手牌与投入(筹码不动账,投入只在结算时划转)。 */
export interface HoldemSeat {
  cards: Card[];
  /** 本手累计投入(参与底池)。 */
  committed: number;
  /** 本街已投入(街清后归零)。 */
  street: number;
  /** 本街是否已行动过(决定街何时结束)。 */
  acted: boolean;
  folded: boolean;
  allIn: boolean;
}

/** 德州扑克对局状态;null = 桌上没有德州对局。 */
export interface HoldemActionRecord {
  phase: Exclude<HoldemPhase, 'idle' | 'runout'>;
  actor: 'ai' | 'player';
  action: 'blind' | 'fold' | 'check' | 'call' | 'bet' | 'raise';
  /** 本次投入金额；raise 同时记录 raiseTo，避免把目标额误读成追加额。 */
  amount?: number;
  raiseTo?: number;
}

/** 施压 = 成功的主动下注/加注(盲注、跟注、过牌、弃牌不算)。这里只给结果归类,不判断意图。 */
export type HoldemPressureOutcome =
  /** 以对手弃牌结束,该方收池。 */
  | 'wonByFold'
  /** 该方随后自己弃牌。 */
  | 'foldedLater'
  /** 进入摊牌:该方赢 / 被更强牌击败 / 平分。 */
  | 'showdownWon'
  | 'showdownLost'
  | 'showdownTied';

/** 摊牌局按成牌类别计的手数(下标与 POKER_CATS 同序:0 高牌…8 同花顺)。 */
export interface HoldemPressureMadeCount {
  won: number;
  lost: number;
  tied: number;
}

/** 本场施压对局的结果统计(按 AI 视角跨手累计);每手只归一类,弃牌局不涉及任何牌力。 */
export interface HoldemPressureStats {
  /** AI 主动下注/加注过的已结算对局数。 */
  hands: number;
  wonByFold: number;
  foldedLater: number;
  showdownWon: number;
  showdownLost: number;
  showdownTied: number;
  /** 固定 9 项,下标为成牌类别;只统计进入摊牌的施压对局。 */
  made: HoldemPressureMadeCount[];
}

export interface HoldemState {
  phase: HoldemPhase;
  round: number;
  /** 庄位(=小盲,翻牌前先行动、翻牌后后行动);每手轮换。 */
  button: 'ai' | 'player';
  /** 轮到谁;null = 引擎发牌/结清中。 */
  toAct: 'ai' | 'player' | null;
  /** 本街当前最高投入额(跟注目标)。 */
  currentBet: number;
  /** 本街最小加注增量(至少加到 currentBet + minRaise)。 */
  minRaise: number;
  community: Card[];
  ai: HoldemSeat;
  player: HoldemSeat;
  /** 手结束才有值;'split' = 平分底池;null = 进行中。 */
  winner: 'ai' | 'player' | 'split' | null;
  /** 以弃牌结束时不亮弃牌方的底牌;摊牌局双方都亮。 */
  revealHole: boolean;
  byFold: boolean;
  /** 开局设定的手数上限(缺省 = 不限);打满即结束本场。 */
  handLimit?: number;
  /** 已打满手数上限,本场结束(不可再发下一手)。 */
  matchOver?: boolean;
  /** 本手 AI 在最近一次 holdem_act 里填的胜率自估(0–1);没填缺省,发下一手时清空。 */
  pendingEstimate?: number;
  /** 本场胜率自估累计(旧档无此键,按 0 起算)。 */
  estimateStats?: { samples: number; predictedSum: number; actualSum: number };
  /** 本手合法动作流水(旧档缺省为空);不含任何底牌或隐藏信息。 */
  actionLog?: HoldemActionRecord[];
  /** 本场玩家面对下注时的反应次数(按成功决策计,旧档缺省按 0 起算)。 */
  opponentResponseStats?: { facedBet: number; folded: number; continued: number };
  /** 本场施压对局的结果统计(旧档缺省按 0 起算);只记结果,不含下注时的牌力或意图。 */
  pressureStats?: HoldemPressureStats;
  history: HoldemRecord[];
}

export interface HoldemRecord {
  /** 本手结算事务 ID；旧存档记录没有此字段。 */
  settlementId?: string;
  at: string;
  round: number;
  winner: 'ai' | 'player' | 'split';
  /** 'fold' = 弃牌收池;'showdown' = 摊牌比牌。 */
  by: 'fold' | 'showdown';
  pot: number;
  /** 从 AI 视角的本手净变化。 */
  delta: number;
  board: string[];
  playerHole: string[];
  aiHole: string[];
  /** 摊牌局双方的成牌名(弃牌局为空)。 */
  aiMade?: string;
  playerMade?: string;
  /** 本手 AI 的胜率自估(0–1)与结果(赢 1 / 平 0.5 / 输 0);没填自估时缺省。 */
  estimate?: { predicted: number; actual: number };
  /** 本手公开行动流水；弃牌局也只记动作，不含弃牌方底牌。 */
  actionLog?: HoldemActionRecord[];
}

/** 花札一方的收集区(按四类分列;菊上杯 9♥ 在引擎里同时计入种与粕)。 */
export interface HanafudaCollect {
  light: HanaCard[];
  tane: HanaCard[];
  tan: HanaCard[];
  kasu: HanaCard[];
}

export interface HanafudaRecord {
  /** 本局结算事务 ID；旧存档记录没有此字段。 */
  settlementId?: string;
  at: string;
  round: number;
  winner: 'ai' | 'player' | 'draw';
  /** 本局文数(收手者的役分,含翻倍);流局双方 0。 */
  aiScore: number;
  playerScore: number;
  /** 本局谁喊过こいこい(对方收手时触发翻倍)。 */
  koikoiBy: 'ai' | 'player' | null;
  /** 本局 AI 的胜率自估(0–1)与实际结果(赢 1 / 平 0.5 / 输 0);没填自估时缺省。 */
  estimate?: { predicted: number; actual: number };
}

/** 花札(こいこい)对局状态;null = 桌上没有花札对局。 */
export interface HanafudaState {
  /** idle = 已选花札待发牌;playHand = 轮到 turnOwner 打手牌;decide = 成役后等收手/继续;over = 整场结束(牌留桌上)。 */
  phase: 'idle' | 'playHand' | 'decide' | 'over';
  round: number;
  /** 本局先手(每局轮换)。 */
  firstMover: 'ai' | 'player';
  turnOwner: 'ai' | 'player';
  aiHand: HanaCard[];
  playerHand: HanaCard[];
  /** 场牌(公共明牌;同月叠摞表现为同月多张,3 张成摞可整摞收)。 */
  field: HanaCard[];
  /** 山札(剩余牌堆)。 */
  deck: HanaCard[];
  aiCollect: HanafudaCollect;
  playerCollect: HanafudaCollect;
  /** 双方本局实时役分(公开信息,面板与回执都展示)。 */
  aiScore: number;
  playerScore: number;
  /** 整场累计文(每局结算后累加;终局按它比总分)。 */
  matchScores: { ai: number; player: number };
  /** 当前行动方回合开始时的役分(回合末对比判定"新增/增分"→ こいこい 决策)。 */
  turnStartScore: number;
  aiKoikoi: boolean;
  playerKoikoi: boolean;
  /** 本局胜者;draw = 流局;null = 进行中。 */
  winner: 'ai' | 'player' | 'draw' | null;
  /** 整场(配置局数)打完;over 阶段牌面留桌,可再来一局。 */
  matchOver: boolean;
  finalWinner: 'ai' | 'player' | 'draw' | null;
  /** 场牌同月 2 张时等待选收哪一张的决策方(出手牌或翻山札都可能触发)。 */
  pickOwner: 'ai' | 'player' | null;
  pickCards: HanaCard[];
  /** 进入 pick 前打出/翻出的那张牌(pick 完成时与所选场牌一起收走)。 */
  pendingCard: HanaCard | null;
  /** pick 完成后还要不要翻山札(true = 打出手牌触发的选择,选完继续翻牌)。 */
  pendingDraw: boolean;
  /** 最近一次公开翻出的山札（旧存档可缺省）。不是空手时暗补的牌。 */
  lastReveal?: { card: HanaCard; round: number; side: 'ai' | 'player' };
  /** 成役提示(最近一次役变化的新增役名,面板横幅与回执用)。 */
  newYaku: string[];
  /** 本局 AI 最近一次填的胜率自估(0–1);没填缺省,结算消费后清空(旧档无此键)。 */
  pendingEstimate?: number;
  /** 本场(跨局保留)胜率自估累计(旧档无此键,按 0 起算)。 */
  estimateStats?: { samples: number; predictedSum: number; actualSum: number };
  history: HanafudaRecord[];
}

export interface PendingSettlement {
  /** 由本次结算生成；桌面文件是事务恢复锚点。 */
  settlementId: string;
  review?: SelfReviewEntry;
}

export interface TableState {
  /** 每次写盘 +1;面板据此丢弃旧帧。 */
  version: number;
  /** 当前对局类型;null = 空桌等选游戏。 */
  game: 'blackjack' | 'oldmaid' | 'holdem' | 'hanafuda' | 'itemb' | null;
  blackjack: BlackjackState | null;
  oldmaid: OldMaidState | null;
  holdem: HoldemState | null;
  hanafuda: HanafudaState | null;
  /** 21点道具版对局状态;null = 桌上没有道具版对局。 */
  itemBlackjack: ItemBlackjackState | null;
  ai: SeatState;
  player: SeatState;
  shoe: Card[];
  drawn: number;
  /** 每个游戏独立的座位(筹码+战绩,互不干涉);ai/player 是当前活动局的实时副本。 */
  gameSeats: Partial<Record<'blackjack' | 'oldmaid' | 'holdem' | 'hanafuda' | 'itemb', { ai: SeatState; player: SeatState }>>;
  /** 全局 ai/player 座位属于哪个游戏(筹码按游戏分开计的归属标记)。 */
  seatsOwner: 'blackjack' | 'oldmaid' | 'holdem' | 'hanafuda' | 'itemb' | null;
  /** 结算已写入桌面但个人复盘或事务清理尚未完成时的恢复记录。旧存档缺省为空。 */
  pendingSettlement?: PendingSettlement;
}

export function newSeat(startChips: number): SeatState {
  return { chips: startChips, wins: 0, losses: 0, pushes: 0, net: 0, bankruptcies: 0 };
}

export function newBlackjackState(aiRole: Role): BlackjackState {
  return {
    phase: 'betting',
    aiRole,
    round: 1,
    bet: 0,
    insurance: 0,
    insuranceOutcome: 'none',
    hands: [],
    activeHand: 0,
    dealerCards: [],
    holeRevealed: false,
    dealerActing: false,
    history: [],
  };
}

export function newOldMaidState(): OldMaidState {
  return {
    aiHand: [],
    playerHand: [],
    discards: [],
    hiddenCard: null,
    turnOwner: 'player',
    winner: null,
    score: { ai: 0, player: 0 },
    history: [],
  };
}

export function newHoldemSeat(): HoldemSeat {
  return { cards: [], committed: 0, street: 0, acted: false, folded: false, allIn: false };
}

export function newHanafudaState(firstMover: 'ai' | 'player'): HanafudaState {
  return {
    phase: 'idle',
    round: 0,
    firstMover,
    turnOwner: firstMover,
    aiHand: [],
    playerHand: [],
    field: [],
    deck: [],
    aiCollect: { light: [], tane: [], tan: [], kasu: [] },
    playerCollect: { light: [], tane: [], tan: [], kasu: [] },
    aiScore: 0,
    playerScore: 0,
    matchScores: { ai: 0, player: 0 },
    turnStartScore: 0,
    aiKoikoi: false,
    playerKoikoi: false,
    winner: null,
    matchOver: false,
    finalWinner: null,
    pickOwner: null,
    pickCards: [],
    pendingCard: null,
    pendingDraw: false,
    newYaku: [],
    history: [],
  };
}

export function newHoldemState(button: 'ai' | 'player'): HoldemState {
  return {
    phase: 'idle',
    round: 0,
    button,
    toAct: null,
    currentBet: 0,
    minRaise: 0,
    community: [],
    ai: newHoldemSeat(),
    player: newHoldemSeat(),
    winner: null,
    revealHole: false,
    byFold: false,
    history: [],
  };
}

export function newTable(startChips: number): TableState {
  return {
    version: 0,
    game: null,
    blackjack: null,
    oldmaid: null,
    holdem: null,
    hanafuda: null,
    itemBlackjack: null,
    ai: newSeat(startChips),
    player: newSeat(startChips),
    shoe: [],
    drawn: 0,
    gameSeats: {},
    seatsOwner: null,
  };
}

const MAX_HAND_HISTORY = 50;

export function recordHand(state: TableState, record: HandRecord): void {
  state.blackjack!.history.unshift(record);
  if (state.blackjack!.history.length > MAX_HAND_HISTORY) state.blackjack!.history.length = MAX_HAND_HISTORY;
}

const MAX_MATCH_HISTORY = 10;

export function recordOldMaid(state: TableState, record: OldMaidRecord): void {
  state.oldmaid!.history.unshift(record);
  if (state.oldmaid!.history.length > MAX_MATCH_HISTORY) state.oldmaid!.history.length = MAX_MATCH_HISTORY;
}

const MAX_HELDOM_HISTORY = 30;

export function recordHoldem(state: TableState, record: HoldemRecord): void {
  state.holdem!.history.unshift(record);
  if (state.holdem!.history.length > MAX_HELDOM_HISTORY) state.holdem!.history.length = MAX_HELDOM_HISTORY;
}

const MAX_HANAFUDA_HISTORY = 30;

export function recordHanafuda(state: TableState, record: HanafudaRecord): void {
  state.hanafuda!.history.unshift(record);
  if (state.hanafuda!.history.length > MAX_HANAFUDA_HISTORY) state.hanafuda!.history.length = MAX_HANAFUDA_HISTORY;
}

export function formatHand(cards: readonly Card[]): string[] {
  return cards.map((card) => formatCard(card));
}
