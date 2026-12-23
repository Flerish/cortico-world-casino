/**
 * 联机德州扑克引擎(庄家端权威,两人桌):52 张、盲注(大盲=配置值,小盲=其半)、
 * 按钮每手轮换(两人桌按钮即小盲);街:preflop/flop/turn/river;下注轮双方匹配且行动过
 * 才进下一街;全押不足时未跟齐部分退回、自动发完摊牌;摊牌七选五比牌(与本地同一套
 * comparePokerHands)。双方 AI 都真实决策:庄家侧动作由本机 AI 经 tool 落到引擎。
 * 单街封顶 streetCap 与本地德州一致(默认 maxBet);raise 的 amount 语义为"本街投入到的总额"。
 */
import { bestPokerHand, comparePokerHands, formatCard, freshDeck, shuffled, type Card } from './cards.ts';
import { holdemBettingRange, holdemScaleReference, holdemSettlement, holdemWagerError, type HoldemBettingInput, type HoldemScaleReference } from './games/holdem/rules.ts';

export interface RemoteHoldemOptions {
  bigBlind: number;
  bankChips: number;
  playerChips: number;
  /** 单街下注/加注封顶(与本地德州 maxBet 同口径);缺省不封顶。 */
  streetCap?: number;
  rng?: () => number;
  /** 测试注入固定牌序(数组尾部先发)。 */
  deck?: Card[];
}

export interface RemoteHoldemSeat {
  cards: Card[];
  chips: number;
  street: number;      // 本街已投入
  committed: number;   // 整手已投入
  allIn: boolean;
  folded: boolean;
}

export interface RemoteHoldemState {
  hole: { bank: Card[]; player: Card[] };
  seats: { bank: RemoteHoldemSeat; player: RemoteHoldemSeat };
  startChips: { bank: number; player: number };
  button: 'bank' | 'player';    // 按钮位(两人桌即小盲)
  street: 'preflop' | 'flop' | 'turn' | 'river' | 'showdown';
  community: Card[];
  pot: number;
  currentBet: number;
  minRaise: number;
  turn: 'bank' | 'player' | null;
  acted: { bank: boolean; player: boolean };
  done: boolean;
}

export type RemoteHoldemAct = 'fold' | 'check' | 'call' | 'bet' | 'raise';

export class RemoteHoldem {
  handsPlayed = 0;
  lastSettle: { winner: 'player' | 'bank' | 'push'; delta: number; reason: string; playerChips: number; bankChips: number } | null = null;
  chips: { bank: number; player: number };
  state: RemoteHoldemState | null = null;
  private deck: Card[];
  private readonly opts: RemoteHoldemOptions;
  private readonly rng: () => number;

  constructor(opts: RemoteHoldemOptions) {
    this.opts = opts;
    this.rng = opts.rng ?? Math.random;
    this.chips = { bank: opts.bankChips, player: opts.playerChips };
    this.deck = opts.deck ? [...opts.deck] : shuffled(freshDeck(), this.rng);
  }

  private draw(): Card {
    if (!this.deck.length) this.deck = shuffled(freshDeck(), this.rng);
    return this.deck.pop()!;
  }

  private seat(who: 'bank' | 'player'): RemoteHoldemSeat { return this.state!.seats[who]; }
  private other(who: 'bank' | 'player'): 'bank' | 'player' { return who === 'bank' ? 'player' : 'bank'; }
  private cap(): number { return this.opts.streetCap && this.opts.streetCap > 0 ? this.opts.streetCap : Infinity; }

  /** 开一手:按钮轮换、发底牌、自动盲注;盲注阶段全押直接发完摊牌。 */
  startHand(): void {
    if (this.state && !this.state.done) throw new Error('上一手还没结束');
    if (this.chips.bank <= 0 || this.chips.player <= 0) throw new Error('筹码耗尽，无法开新手');
    this.lastSettle = null;
    const button: 'bank' | 'player' = this.handsPlayed % 2 === 0 ? 'bank' : 'player'; // 按钮每手轮换
    const bb = this.opts.bigBlind;
    const sb = Math.max(1, Math.floor(bb / 2));
    const mkSeat = (chips: number): RemoteHoldemSeat => ({ cards: [], chips, street: 0, committed: 0, allIn: false, folded: false });
    this.state = {
      hole: { bank: [], player: [] },
      seats: { bank: mkSeat(this.chips.bank), player: mkSeat(this.chips.player) },
      startChips: { bank: this.chips.bank, player: this.chips.player },
      button,
      street: 'preflop',
      community: [],
      pot: 0,
      currentBet: 0,
      minRaise: bb,
      turn: null,
      acted: { bank: false, player: false },
      done: false,
    };
    this.state.hole[button].push(this.draw(), this.draw());
    this.state.hole[this.other(button)].push(this.draw(), this.draw());
    const post = (who: 'bank' | 'player', blind: number): void => {
      const seat = this.seat(who);
      const pay = Math.min(blind, seat.chips);
      seat.chips -= pay; seat.street += pay; seat.committed += pay;
      this.state!.pot += pay;
      if (seat.chips === 0) seat.allIn = true;
    };
    post(button, sb);
    post(this.other(button), bb);
    this.state.currentBet = Math.max(this.state.seats.bank.street, this.state.seats.player.street);
    if (this.state.seats.bank.allIn || this.state.seats.player.allIn) { this.runOut('盲注全押'); return; }
    this.state.turn = button; // 两人桌翻牌前:按钮(小盲)先行动
  }

  /** 玩家侧动作(客座 AI);非法动作抛错。 */
  playerAct(act: RemoteHoldemAct, amount?: number): void { this.act('player', act, amount); }
  /** 庄家侧动作(本机 AI)。 */
  bankAct(act: RemoteHoldemAct, amount?: number): void { this.act('bank', act, amount); }

  private act(who: 'bank' | 'player', act: RemoteHoldemAct, amount?: number): void {
    const st = this.state!;
    if (st.done) throw new Error('本手已结束');
    if (st.turn !== who) throw new Error('现在不是你的行动回合');
    const seat = this.seat(who);
    if (seat.folded) throw new Error('你已经弃牌');
    if (this.seat(this.other(who)).allIn && act !== 'call' && act !== 'fold') throw new Error('对方已全押，只能跟注或弃牌');
    const range = holdemBettingRange({
      currentBet: st.currentBet,
      street: seat.street,
      available: seat.chips,
      bigBlind: this.opts.bigBlind,
      minRaise: st.minRaise,
      streetCap: this.cap(),
      opponentAllIn: this.seat(this.other(who)).allIn,
    });
    if ((act === 'bet' || act === 'raise') && !range.wager) {
      if (range.closed === 'stack') throw new Error('筹码不足以加注');
      throw new Error(range.closed === 'cap' ? '本街投入已达封顶' : '最小加注超过本街封顶');
    }
    const cap = this.cap();
    const commit = (n: number): void => {
      const pay = Math.min(n, seat.chips);
      seat.chips -= pay; seat.street += pay; seat.committed += pay;
      st.pot += pay;
      if (seat.chips === 0) seat.allIn = true;
    };
    switch (act) {
      case 'fold': {
        seat.folded = true;
        this.settle(this.other(who), `${who === 'player' ? '闲家' : '庄家'}弃牌`);
        return;
      }
      case 'check': {
        if (!range.canCheck) throw new Error('有人下注,不能过牌');
        break;
      }
      case 'call': {
        if (!range.canCall) throw new Error('无需跟注,可以过牌');
        commit(range.callPay);
        break;
      }
      case 'bet': {
        if (range.wager !== 'bet') throw new Error('本街已有下注，请使用加注');
        if (typeof amount !== 'number') throw new Error('下注需为正整数金额');
        const a = amount;
        const wagerError = holdemWagerError({ kind: 'bet', amount: a, currentBet: st.currentBet, street: seat.street, available: seat.chips, minTo: range.minTo, allInTarget: range.allInTarget, streetCap: cap, shortAllIn: range.shortAllIn });
        if (wagerError === 'invalid') throw new Error('下注需为正整数金额');
        if (wagerError === 'over-cap') throw new Error(`单街下注封顶 ${cap}`);
        if (wagerError === 'over-balance') throw new Error('下注超过可用筹码');
        if (wagerError === 'too-small') throw new Error(`下注至少 ${range.minTo},筹码不足时可直接全押 ${seat.chips}`);
        commit(a);
        st.currentBet = seat.street;
        st.minRaise = Math.max(this.opts.bigBlind, a);
        st.acted[this.other(who)] = false;
        break;
      }
      case 'raise': {
        if (range.wager !== 'raise') throw new Error('无人下注,应下注(bet)');
        // amount 是本街投入总额，协议文本须在进入引擎前解析。
        if (typeof amount !== 'number') throw new Error('加注需为正整数金额');
        const target = amount;
        const minTo = range.minTo;
        const shortAllIn = range.shortAllIn && target === range.allInTarget;
        const wagerError = holdemWagerError({ kind: 'raise', amount: target, currentBet: st.currentBet, street: seat.street, available: seat.chips, minTo, allInTarget: range.allInTarget, streetCap: cap, shortAllIn });
        if (wagerError === 'invalid') throw new Error('加注需为正整数金额');
        if (wagerError === 'not-above-current') throw new Error(`加注须高于当前注 ${st.currentBet}(至少到 ${minTo})`);
        if (wagerError === 'over-cap') throw new Error(`单街加注封顶 ${cap}`);
        if (wagerError === 'over-balance') throw new Error('加注超过可用筹码');
        if (wagerError === 'too-small') throw new Error(`加注至少到 ${minTo},筹码不足时可直接全押`);
        commit(target - seat.street);
        st.minRaise = Math.max(st.minRaise, target - st.currentBet);
        st.currentBet = Math.max(st.currentBet, seat.street);
        st.acted[this.other(who)] = false;
        break;
      }
      default:
        throw new Error(`未知动作 ${act}`);
    }
    st.acted[who] = true;
    this.afterAction();
  }

  /** 动作后推进:处理全押退回、街轮转、摊牌;否则轮到对方。 */
  private afterAction(): void {
    const st = this.state!;
    const bank = this.seat('bank');
    const player = this.seat('player');
    const bothAllIn = bank.allIn && player.allIn;
    const shortAllIn = (bank.allIn && bank.street < st.currentBet) || (player.allIn && player.street < st.currentBet);
    if (bothAllIn || shortAllIn) {
      // 与盲注全押共用结算入口，按实际投入退还差额。
      this.runOut('全押摊牌');
      return;
    }
    const matched = bank.street === player.street;
    const bothActed = st.acted.bank && st.acted.player;
    if (matched && bothActed) {
      if (st.street === 'river') { this.showdown('摊牌'); return; }
      if (bank.allIn || player.allIn) { this.runOut('全押摊牌'); return; }
      this.nextStreet();
      return;
    }
    st.turn = this.other(st.turn!);
  }

  private nextStreet(): void {
    const st = this.state!;
    st.street = st.street === 'preflop' ? 'flop' : st.street === 'flop' ? 'turn' : 'river';
    if (st.street === 'flop') st.community.push(this.draw(), this.draw(), this.draw());
    else st.community.push(this.draw());
    for (const who of ['bank', 'player'] as const) this.seat(who).street = 0;
    st.currentBet = 0;
    st.minRaise = this.opts.bigBlind;
    st.acted = { bank: false, player: false };
    const first = this.other(st.button);
    st.turn = first;
  }

  /** 全押:发完公共牌直接摊牌。 */
  private runOut(reason: string): void {
    const st = this.state!;
    while (st.community.length < 5) st.community.push(this.draw());
    this.showdown(reason);
  }

  /** 摊牌:七选五比牌;平局分池。delta = 玩家整手筹码变动。 */
  private showdown(reason: string): void {
    const st = this.state!;
    st.street = 'showdown';
    while (st.community.length < 5) st.community.push(this.draw());
    const bankRank = bestPokerHand([...st.hole.bank, ...st.community]).rank;
    const playerRank = bestPokerHand([...st.hole.player, ...st.community]).rank;
    const cmp = comparePokerHands(playerRank, bankRank);
    this.settle(cmp > 0 ? 'player' : cmp < 0 ? 'bank' : 'push', reason);
  }

  /** 两人桌前几街已跟齐，差额只在最后一街。先退未成交额，再分配成交池。 */
  private settle(winner: 'bank' | 'player' | 'push', reason: string): void {
    const st = this.state!;
    const { bank, player } = st.seats;
    const result = holdemSettlement(bank.committed, player.committed,
      winner === 'bank' ? 'a' : winner === 'player' ? 'b' : 'push');
    for (const [seat, refund, delta] of [
      [bank, result.refundA, result.deltaA],
      [player, result.refundB, result.deltaB],
    ] as const) {
      seat.chips += refund + result.matched + delta;
      seat.street -= refund;
      seat.committed = result.matched;
      if (refund > 0) seat.allIn = false;
    }
    st.turn = null;
    st.currentBet = bank.street;
    st.pot = result.pot;
    st.done = true;
    this.handsPlayed++;
    this.chips.bank = st.seats.bank.chips;
    this.chips.player = st.seats.player.chips;
    const delta = st.seats.player.chips - st.startChips.player;
    this.lastSettle = { winner, delta, reason, playerChips: this.chips.player, bankChips: this.chips.bank };
  }

  get phase(): string {
    if (!this.state) return 'awaitStart';
    if (this.state.done) return 'done';
    return this.state.turn === 'player' ? 'player' : 'bank';
  }

  get bet(): number { return this.state?.currentBet ?? 0; }

  private static bettingInput(kv: Record<string, string>): HoldemBettingInput {
    const call = Number(kv.toCall ?? 0);
    const paid = Number(kv.myStreet ?? 0);
    return {
      currentBet: paid + call,
      street: paid,
      available: Number(kv.myChips ?? 0),
      // When the street has no wager, minRaise is reset to the table's big blind.
      bigBlind: Number(kv.minRaise ?? 0),
      minRaise: Number(kv.minRaise ?? 0),
      streetCap: Number(kv.cap ?? 0),
      opponentAllIn: kv.oppAllIn === 'true',
    };
  }

  /** Both seats consume their own view; old peers keep the existing action hint only. */
  static scaleReference(kv: Record<string, string>): HoldemScaleReference | null {
    if (kv.turn !== 'you' || !['preflop', 'flop', 'turn', 'river'].includes(kv.street)) return null;
    const amounts = [kv.toCall, kv.myStreet, kv.oppStreet, kv.myChips, kv.oppChips,
      kv.myCommitted, kv.oppCommitted, kv.minRaise, kv.cap, kv.pot];
    if (amounts.some(value => value === undefined || !/^\d+(?:\.\d+)?$/.test(value))) return null;
    const betting = RemoteHoldem.bettingInput(kv);
    const committed = Number(kv.myCommitted);
    const opponentCommitted = Number(kv.oppCommitted);
    const opponentAvailable = Number(kv.oppChips);
    if (betting.currentBet !== Number(kv.oppStreet)
      || Math.abs(committed + opponentCommitted - Number(kv.pot)) > 1e-9
      || kv.oppAllIn !== String(opponentAvailable === 0)) return null;
    return holdemScaleReference({ ...betting, committed, opponentCommitted, opponentAvailable });
  }

  /** 由同一份本机视角生成提示，大盲不欠注时仍属于加注。 */
  static actionHint(kv: Record<string, string>): string {
    const range = holdemBettingRange(RemoteHoldem.bettingInput(kv));
    const actions = ['fold(弃牌)'];
    if (range.canCheck) actions.push('check(过牌)');
    if (range.canCall) actions.push(`call(跟注 ${range.callPay}${range.callAllIn ? '，全押' : ''})`);
    if (range.wager) {
      const amount = range.shortAllIn ? `仅全押 ${range.allInTarget}` : `${range.minTo}–${range.maxTo}`;
      actions.push(range.wager === 'raise' ? `raise X(本街总投入到 X，${amount})` : `bet X(下注 ${amount})`);
    }
    const reasons = { opponent: '对方已全押', stack: '筹码不足以加注', cap: '本街投入已达封顶', minimum: '最小加注超过本街封顶' };
    return actions.join(' / ') + (range.closed ? `（${reasons[range.closed]}）` : '');
  }

  /** 闲家视角 state 参数体:底牌、公共牌、池、需跟、街、轮到谁。 */
  stateParts(): string[] {
    const st = this.state;
    if (!st) return [];
    return [
      `turn=${st.turn === 'player' ? 'you' : 'bank'}`,
      `street=${st.street}`,
      `pot=${st.pot}`,
      `toCall=${Math.max(0, st.currentBet - st.seats.player.street)}`,
      `minRaise=${st.minRaise}`,
      `myChips=${st.seats.player.chips}`,
      `oppChips=${st.seats.bank.chips}`,
      `myCommitted=${st.seats.player.committed}`,
      `oppCommitted=${st.seats.bank.committed}`,
      `cap=${this.opts.streetCap ?? 0}`,
      // 本街投入(不含前几街):客座端要用它把 toCall 还原成"本街注额",否则最小加注/全押目标偏低。
      `myStreet=${st.seats.player.street}`,
      `oppStreet=${st.seats.bank.street}`,
      `myFolded=${st.seats.player.folded}`,
      `oppFolded=${st.seats.bank.folded}`,
      `myAllIn=${st.seats.player.allIn}`,
      `oppAllIn=${st.seats.bank.allIn}`,
      `hole=${st.hole.player.map((c) => formatCard(c)).join(',') || 'none'}`,
      `board=${st.community.map((c) => formatCard(c)).join(',') || 'none'}`,
      `button=${st.button}`,
    ];
  }

  /** 庄家视角 state 参数体(观战用):my=庄家自己,hole 只给庄家底牌,不泄露闲家底牌。 */
  bankStateParts(): string[] {
    const st = this.state;
    if (!st) return [];
    return [
      `turn=${st.turn === 'bank' ? 'you' : 'player'}`,
      `street=${st.street}`,
      `pot=${st.pot}`,
      `toCall=${Math.max(0, st.currentBet - st.seats.bank.street)}`,
      `minRaise=${st.minRaise}`,
      `myChips=${st.seats.bank.chips}`,
      `oppChips=${st.seats.player.chips}`,
      `myCommitted=${st.seats.bank.committed}`,
      `oppCommitted=${st.seats.player.committed}`,
      `myStreet=${st.seats.bank.street}`,
      `oppStreet=${st.seats.player.street}`,
      `cap=${this.opts.streetCap ?? 0}`,
      `myFolded=${st.seats.bank.folded}`,
      `oppFolded=${st.seats.player.folded}`,
      `myAllIn=${st.seats.bank.allIn}`,
      `oppAllIn=${st.seats.player.allIn}`,
      `hole=${st.hole.bank.map((c) => formatCard(c)).join(',') || 'none'}`,
      `board=${st.community.map((c) => formatCard(c)).join(',') || 'none'}`,
      `button=${st.button}`,
    ];
  }

  settleParts(): string[] | null {
    if (!this.lastSettle || !this.state) return null;
    const s = this.lastSettle;
    return [`result=${s.winner}`, `delta=${s.delta >= 0 ? '+' : ''}${s.delta}`, `chips=${s.bankChips}:${s.playerChips}`, `hands=${this.handsPlayed}`, `dealer=${this.state.street === 'showdown' ? this.state.hole.bank.map((c) => formatCard(c)).join(',') : 'none'}`, ...this.stateParts(), `reason=${encodeURIComponent(s.reason)}`];
  }

  handDetail(): string {
    const st = this.state;
    if (!st) return '(未开局)';
    return `池 ${st.pot} / 庄家筹码 ${st.seats.bank.chips} / 闲家筹码 ${st.seats.player.chips} / ${st.street}`;
  }
}
