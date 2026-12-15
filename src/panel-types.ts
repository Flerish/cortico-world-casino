export interface SeatView {
  chips: number;
  wins: number;
  losses: number;
  pushes: number;
  net: number;
  bankruptcies: number;
}

export interface HandView {
  cards: string[];
  total: number | null;
  bet: number;
  doubled: boolean;
  outcome: string | null;
  active: boolean;
}

export interface HandRecordView {
  dealer: 'ai' | 'player';
  round: number;
  bet: number;
  hands: Array<{ cards: string[]; bet: number; outcome: string }>;
  dealerCards: string[];
  insurance: number;
  insuranceWon: boolean;
  delta: number;
  surrendered: boolean;
  at: string;
}

export interface MatchView {
  at: string;
  rounds: number;
  aiChips: number;
  playerChips: number;
  aiNet: number;
  playerNet: number;
  winner: 'ai' | 'player' | 'tie';
}

export interface ItemResultView {
  at: string;
  round: number;
  banker: 'ai' | 'player';
  winner: 'ai' | 'player' | 'carry' | null;
  reason: string;
  pot: number;
  aiTotal: number;
  playerTotal: number;
  aiCards: string[];
  playerCards: string[];
  itemLog: string[];
}

export interface PanelSnapshot {
  version: number;
  spectate?: boolean;
  spectateResult?: 'win' | 'lose' | 'push';
  activity?: import('./online-protocol.ts').TableActivity[];
  awaitingDeal?: boolean;
  game: 'blackjack' | 'oldmaid' | 'holdem' | 'hanafuda' | 'itemb' | null;
  /** 有未完对局的游戏(打开时面板弹「继续/重新开始」)。 */
  pausedGames?: Array<'blackjack' | 'oldmaid' | 'holdem' | 'hanafuda' | 'itemb'>;
  /** 各游戏自己的筹码(筹码按游戏分开计)。 */
  gameChips?: Partial<Record<'blackjack' | 'holdem' | 'hanafuda' | 'itemb', { ai: number; player: number }>>;
  ai: SeatView;
  player: SeatView;
  minBet: number;
  maxBet: number;
  startChips: number;
  dealerHitsSoft17: boolean;
  /** 花札役分的流派值(役种表浮层用;按部署配置现算)。 */
  hanafudaScores?: { five: number; four: number; three: number };
  hanafudaHits?: Array<{ name: string; points: number }>;
  stopPreview?: ReturnType<typeof import('./hanafuda.ts').hanafudaPayout>;
  matches: MatchView[];
  // ── 21 点(game==='blackjack') ──
  /** 21 点 betting/insurance/playerActing，观战结算为 settled；德州 preflop…；花札 playHand/decide/over。 */
  phase?: string;
  round?: number;
  aiRole?: 'dealer' | 'player';
  bet?: number;
  insurance?: number;
  holeRevealed?: boolean;
  dealerActing?: boolean;
  hands?: HandView[];
  activeHand?: number;
  dealerCards?: string[];
  dealerVisibleTotal?: number | null;
  dealerTotal?: number | null;
  holeCount?: number;
  lastResult?: HandRecordView | null;
  history?: HandRecordView[];
  blackjack?: { round: number; history: HandRecordView[] } | null;
  // ── 抽鬼牌(game==='oldmaid' 或刚结束) ──
  turnOwner?: 'ai' | 'player';
  winner?: 'ai' | 'player' | 'split' | 'draw' | null;
  playerCards?: string[];
  playerHandCount?: number;
  aiHandCount?: number;
  discardPairs?: number;
  lastDiscards?: string[][];
  score?: { ai: number; player: number };
  /** 「再来一局」计数(牌动画 key 用)。 */
  oldmaidPlays?: number;
  /** 终局才亮:开局藏起来的那张牌(进行中不下发)。 */
  hiddenCard?: string | null;
  oldmaidHistory?: Array<{ at: string; draws: number; discardPairs: number; hidden?: string; winner: string }>;
  oldmaid?: {
    winner: 'ai' | 'player' | null;
    score: { ai: number; player: number };
    playerCards: string[];
    aiHandCount: number;
    discards: string[][];
    hiddenCard: string | null;
    history: Array<{ at: string; draws: number; discardPairs: number; hidden?: string; winner: string }>;
  } | null;
  // ── 德州扑克(game==='holdem') ──
  button?: 'ai' | 'player';
  toAct?: 'ai' | 'player' | null;
  revealHole?: boolean;
  byFold?: boolean;
  blinds?: { sb: number; bb: number };
  streetCap?: number;
  currentBet?: number;
  minRaise?: number;
  pot?: number;
  community?: string[];
  aiCards?: string[] | null;
  aiHoleCount?: number;
  aiCommitted?: number;
  playerCommitted?: number;
  playerStreet?: number;
  aiStreet?: number;
  potUncalled?: number;
  handLimit?: number | null;
  aiFolded?: boolean;
  playerFolded?: boolean;
  aiAllIn?: boolean;
  playerAllIn?: boolean;
  lastHoldem?: HoldemRecordView | null;
  holdemHistory?: HoldemRecordView[];
  // ── 花札(game==='hanafuda') ──
  roundsTotal?: number;
  matchOver?: boolean;
  finalWinner?: 'ai' | 'player' | 'draw' | null;
  fieldCards?: Array<{ r: number; s: number; id: number }>;
  /** 花札玩家的手牌(名与抽鬼牌的 playerCards 文本数组区分开)。 */
  handCards?: Array<{ r: number; s: number; id: number }>;
  deckCount?: number;
  aiCollect?: HanafudaCollectView;
  playerCollect?: HanafudaCollectView;
  aiScore?: number;
  playerScore?: number;
  matchScores?: { ai: number; player: number };
  aiKoikoi?: boolean;
  playerKoikoi?: boolean;
  pickOwner?: 'ai' | 'player' | null;
  /** 本地花札：候选顺序就是 pick 的 0/1 顺序。 */
  hanafudaPickKeys?: string[];
  hanafudaLastReveal?: { card: { r: number; s: number; id: number }; round: number; side: 'ai' | 'player' };
  newYaku?: string[];
  hanafudaHistory?: Array<{ at: string; round: number; winner: string; aiScore: number; playerScore: number }>;
  // ── 21点道具版(game==='itemb') ──
  banker?: 'ai' | 'player';
  baseBet?: number;
  carryOver?: number;
  revealed?: boolean;
  aiChips?: number;
  playerChips?: number;
  ibAiCards?: Array<{ text: string; total: number | null }>;
  ibPlayerCards?: Array<{ text: string; total: number | null }>;
  /** 己方手牌合计(含软 A 规则,由引擎代算,不按单张点数硬加)。 */
  ibMyTotal?: number | null;
  ibMySoft?: boolean;
  myItems?: string[];
  oppItemCount?: number;
  /** 对方手上的道具(规则:道具全程公开陈列,只有用不用保密)。 */
  oppItems?: string[];
  offers?: Array<{ item: string; price: number }>;
  glueChoices?: Array<{ rank: number; suit: number; value?: number }> | null;
  raise?: { raiser: 'ai' | 'player' | null; amount: number; cap: number; forced?: boolean; bankerBonus?: boolean };
  waitingFor?: 'decide' | 'item' | 'glue' | 'raise' | 'call' | 'shop' | null;
  publicLog?: string[];
  privateReceipts?: string[];
  itembHistory?: Array<{ round: number; winner: 'ai' | 'player' | 'carry' | null; reason: string; pot: number }>;
  itembLastResult?: ItemResultView | null;
}

export interface HanafudaCollectView {
  light: string[];
  tane: string[];
  tan: string[];
  kasu: string[];
}

export interface HoldemRecordView {
  at: string;
  round: number;
  winner: 'ai' | 'player' | 'split';
  by: 'fold' | 'showdown';
  pot: number;
  delta: number;
  board: string[];
  playerHole: string[];
  aiHole: string[];
  aiMade?: string;
  playerMade?: string;
}

