import { RemoteBlackjack } from './remote-blackjack.ts';
import { RemoteOldMaid } from './remote-oldmaid.ts';
import { RemoteHoldem } from './remote-holdem.ts';
import { RemoteHanafuda } from './remote-hanafuda.ts';
import type { OnlineSessionShape } from './world.ts';
import type { PanelSnapshot } from './panel-types.ts';
import type { Card } from './cards.ts';
import type { HanaCard } from './hanafuda.ts';

export interface SpectateSnapshotContext {
  session: OnlineSessionShape | null;
  myBotId: string;
  minBet: number;
  maxBet: number;
  startChips: number;
  dealerHitsSoft17: boolean;
  holdemBlind: number;
  formatCard: (card: Card) => string;
  handValue: (cards: Card[]) => { total: number };
  parseCardList: (text: string | undefined) => HanaCard[];
  hanafudaCardName: (rank: number, suit: number) => string;
  hanafudaCardKey: (card: HanaCard) => string;
  isKikuKasutori: (card: HanaCard) => boolean;
  HANAFUDA_TANE: number;
}

/** Build the read-only table view from this endpoint's own session perspective. */
export function buildSpectateSnapshot(ctx: SpectateSnapshotContext): Record<string, unknown> {
  const session = ctx.session;
  if (!session) return { state: 'idle' };
  const myId = ctx.myBotId;
  const iAmBank = session.bank === myId;
  const myChips = session.chips[myId] ?? 0;
  const peerChips = session.chips[session.peer] ?? 0;
  const result = session.lastSettle?.result ?? session.engine?.lastSettle?.winner;
  const spectateResult: PanelSnapshot['spectateResult'] = result === 'push' ? 'push'
    : result === 'bank' || result === 'player' ? ((result === 'bank') === iAmBank ? 'win' : 'lose') : undefined;
  const seatView = (chips: number) => ({ chips, wins: 0, losses: 0, pushes: 0, net: 0, bankruptcies: 0 });
  const base = {
    game: session.game as unknown,
    pausedGames: [] as string[],
    // 席位约定:'ai' 位 = 远程对手,'player' 位 = 本机(与面板 T.ai / T.me 标签一致)。
    gameChips: { blackjack: { ai: peerChips, player: myChips }, holdem: null },
    ai: seatView(peerChips),
    player: seatView(myChips),
    minBet: ctx.minBet,
    maxBet: ctx.maxBet,
    startChips: ctx.startChips,
    dealerHitsSoft17: ctx.dealerHitsSoft17,
    matches: [],
    spectate: true,
    spectateResult,
    activity: session.activity,
    awaitingDeal: !session.engine && !session.lastState && !session.lastSettle,
  };
  const engine = session.engine;
  const { formatCard, handValue, parseCardList } = ctx;

  if (session.game === 'blackjack') {
    const bj = engine ? (engine as RemoteBlackjack) : null;
    const aiRole: PanelSnapshot['aiRole'] = iAmBank ? 'player' : 'dealer';
    const dealer = iAmBank ? 'player' : 'ai';
    const round = session.settledHand?.round ?? session.handsTotal + 1;
    const settledAt = session.settledHand?.at ?? new Date(session.lastIncomingAt).toISOString();
    if (!bj) {
      const kv = session.lastState ?? {};
      const settleKv = session.lastSettle ?? {};
      const outcomeKv: 'win' | 'lose' | 'push' | null = settleKv.result ? (settleKv.result === 'player' ? 'win' : settleKv.result === 'bank' ? 'lose' : 'push') : null;
      const settledDealer = settleKv.dealer && settleKv.dealer !== 'none' ? String(settleKv.dealer).split(',') : null;
      const settledDealerTotal = settledDealer ? handValue(parseCardList(settledDealer.join(','))).total : null;
      const cards = settleKv.cards ?? kv.cards;
      const playerCards = cards && cards !== 'none' ? cards.split(',') : [];
      const bet = Number(settleKv.bet ?? kv.bet ?? 0);
      const acting = !outcomeKv && Boolean(kv.actions && kv.actions !== 'none');
      const total = settleKv.cards && playerCards.length ? handValue(parseCardList(cards)).total : kv.total ? Number(kv.total) : null;
      return { state: 'active', snapshot: {
        ...base, game: 'blackjack', phase: outcomeKv ? 'settled' : acting ? 'playerActing' : 'betting', round, aiRole, bet, insurance: 0,
        holeRevealed: Boolean(settledDealer), dealerActing: false,
        hands: [{ cards: playerCards, total, bet, doubled: false, outcome: outcomeKv, active: acting && kv.turn === 'you' }], activeHand: 0,
        dealerCards: settledDealer ?? (kv.up && kv.up !== 'none' ? [kv.up] : []),
        dealerVisibleTotal: settledDealerTotal ?? (kv.dealerUp ? Number(kv.dealerUp) : null), dealerTotal: settledDealerTotal,
        holeCount: settledDealer ? 0 : (kv.up && kv.up !== 'none' ? 1 : 0),
        lastResult: outcomeKv ? { dealer, round, bet, hands: [{ cards: playerCards, bet, outcome: outcomeKv }], dealerCards: settledDealer ?? [], insurance: 0, insuranceWon: false, delta: Number(settleKv.delta ?? 0), surrendered: false, at: settledAt } : null,
        history: [],
      } };
    }
    const h = bj.hand;
    const settle = bj.lastSettle;
    const dealerCards: Card[] = h ? h.dealerCards : [];
    const playerCards: Card[] = h ? h.playerCards : [];
    const holeRevealed = h ? !h.holeHidden : Boolean(settle);
    const dealerVisible = holeRevealed ? dealerCards : dealerCards.slice(0, 1);
    const outcome: 'win' | 'lose' | 'push' | null = settle ? (settle.winner === 'player' ? 'win' : settle.winner === 'bank' ? 'lose' : 'push') : null;
    const bet = bj.bet;
    return { state: 'active', snapshot: {
      ...base, game: 'blackjack', phase: settle ? 'settled' : bj.phase === 'awaitBet' ? 'betting' : 'playerActing', round, aiRole, bet, insurance: 0,
      holeRevealed, dealerActing: bj.phase === 'dealer',
      hands: [{ cards: playerCards.map(formatCard), total: playerCards.length ? handValue(playerCards).total : null, bet, doubled: false, outcome, active: bj.phase === 'player' }], activeHand: 0,
      dealerCards: dealerVisible.map(formatCard), dealerVisibleTotal: dealerVisible.length ? handValue(dealerVisible).total : null,
      dealerTotal: holeRevealed && dealerCards.length ? handValue(dealerCards).total : null, holeCount: dealerCards.length - dealerVisible.length,
      lastResult: settle ? { dealer, round, bet, hands: [{ cards: playerCards.map(formatCard), bet, outcome }], dealerCards: dealerCards.map(formatCard), insurance: 0, insuranceWon: false, delta: settle.delta, surrendered: false, at: settledAt } : null,
      history: [],
    } };
  }

  if (session.game === 'oldmaid') {
    const om = engine as RemoteOldMaid;
    if (!om?.state) {
      const kv = { ...session.lastState, ...session.lastSettle };
      const own = kv.cards && kv.cards !== 'none' ? kv.cards.split(',') : [];
      const settledHidden = session.lastSettle?.hidden && session.lastSettle.hidden !== 'none' ? String(session.lastSettle.hidden) : null;
      return { state: 'active', snapshot: { ...base, game: 'oldmaid', turnOwner: kv.turn === 'you' ? 'player' : 'ai', winner: null,
        playerCards: own, playerHandCount: own.length, aiHandCount: Number(kv.oppCount ?? 0), discardPairs: Number(kv.pairs ?? 0), lastDiscards: [],
        score: { ai: 0, player: 0 }, hiddenCard: settledHidden, oldmaidPlays: session.handsTotal, oldmaidHistory: [] } };
    }
    const st = om.state;
    const myHand = iAmBank ? st.bankHand : st.playerHand;
    const peerHand = iAmBank ? st.playerHand : st.bankHand;
    return { state: 'active', snapshot: { ...base, game: 'oldmaid', turnOwner: st.turn === 'bank' ? 'player' : 'ai', winner: null,
      playerCards: myHand.map(formatCard), playerHandCount: myHand.length, aiHandCount: peerHand.length, discardPairs: st.discards.length,
      lastDiscards: st.discards.slice(-3).map(pair => pair.map(formatCard)), score: { ai: 0, player: 0 },
      hiddenCard: st.done ? formatCard(st.hidden) : null, oldmaidPlays: session.handsTotal, oldmaidHistory: [] } };
  }

  if (session.game === 'hanafuda') {
    const hf = engine as RemoteHanafuda;
    const parseProtocolCards = (text: string | undefined): Array<{ r: number; s: number; id: number }> =>
      parseCardList(text).map(c => ({ r: c.rank, s: c.suit, id: 0 }));
    const collectView = (names: string) => {
      const list = names && names !== 'none' ? names.split(',').filter(Boolean) : [];
      const kinds: Record<string, 'light' | 'tane' | 'kasu' | 'tan'> = { '♠': 'light', '♥': 'tane', '♣': 'kasu', '♦': 'tan' };
      const view: Record<'light' | 'tane' | 'tan' | 'kasu', string[]> = { light: [], tane: [], tan: [], kasu: [] };
      for (const name of list) {
        const card = parseCardList(name)[0];
        const kind = kinds[name.slice(0, 1)] ?? 'kasu';
        view[kind].push(ctx.hanafudaCardName(card!.rank, card!.suit));
      }
      if (view.tane.includes(ctx.hanafudaCardName(9, ctx.HANAFUDA_TANE))) view.kasu.push('菊上杯(兼粕)');
      return view;
    };
    if (!hf?.state) {
      const kv = session.lastState ?? {};
      const myHand = parseProtocolCards(kv.yourHand);
      return { state: 'active', snapshot: { ...base, game: 'hanafuda', phase: kv.stage === 'pick' ? 'playHand' : kv.stage === 'decide' ? 'decide' : 'playHand',
        round: session.settledHand?.round ?? session.handsTotal + 1, roundsTotal: 0, turnOwner: kv.turn === 'you' ? 'player' : 'ai', matchOver: false, finalWinner: null,
        fieldCards: parseProtocolCards(kv.field), handCards: myHand, aiHandCount: Number(kv.oppCount ?? 8), deckCount: Number(kv.deck ?? 0),
        aiCollect: collectView(kv.oppCollect ?? ''), playerCollect: collectView(kv.myCollect ?? ''), aiScore: Number(kv.oppScore ?? 0), playerScore: Number(kv.myScore ?? 0),
        pickOwner: kv.stage === 'pick' ? (kv.turn === 'you' ? 'player' : 'ai') : null,
        hanafudaPickKeys: (() => { const raw = String(kv.pickCards ?? ''); return !raw || raw === 'none' ? [] : parseProtocolCards(raw).map(c => `${c.r}:${c.s}:${c.id}`); })(),
        newYaku: (() => { const raw = String(kv.newYaku ?? ''); if (!raw || raw === 'none') return []; try { return decodeURIComponent(raw).split('·'); } catch { return raw.split('·'); } })(), hanafudaHistory: [] } };
    }
    const st = hf.state;
    const myView = (cards: HanaCard[]) => cards.map(c => ({ r: c.rank, s: c.suit, id: c.id }));
    const collectViewOf = (who: 'bank' | 'player') => {
      const c = who === 'bank' ? st.bankCollect : st.playerCollect;
      return { light: c.light.map(x => ctx.hanafudaCardName(x.rank, x.suit)), tane: c.tane.map(x => ctx.hanafudaCardName(x.rank, x.suit)),
        tan: c.tan.map(x => ctx.hanafudaCardName(x.rank, x.suit)), kasu: [...c.kasu.map(x => ctx.hanafudaCardName(x.rank, x.suit)), ...c.tane.filter(ctx.isKikuKasutori).map(() => '菊上杯(兼粕)')] };
    };
    return { state: 'active', snapshot: { ...base, game: 'hanafuda', phase: st.pickOwner ? 'playHand' : st.phase === 'decide' ? 'decide' : 'playHand',
      round: session.settledHand?.round ?? session.handsTotal + 1, roundsTotal: 0, turnOwner: st.turn === 'bank' ? 'player' : 'ai', matchOver: false, finalWinner: null,
      fieldCards: myView(st.field), handCards: myView(st.bankHand), aiHandCount: st.playerHand.length, deckCount: st.deck.length,
      aiCollect: collectViewOf('player'), playerCollect: collectViewOf('bank'), aiScore: st.playerScore, playerScore: st.bankScore,
      pickOwner: st.pickOwner ? (st.pickOwner === 'bank' ? 'player' : 'ai') : null,
      hanafudaPickKeys: st.pickOwner ? st.pickCards.map(ctx.hanafudaCardKey) : [], newYaku: st.newYaku, hanafudaHistory: [] } };
  }

  const hd = engine as RemoteHoldem;
  if (!hd?.state) {
    const kv = session.lastState ?? {};
    const settle = session.lastSettle;
    const hole = settle?.hole ?? kv.hole;
    const holeCards = hole && hole !== 'none' ? hole.split(',') : [];
    const myStreet = Number(kv.myStreet ?? 0), oppStreet = Number(kv.oppStreet ?? 0), toCall = Number(kv.toCall ?? 0);
    const reason = settle?.reason ?? '';
    let decodedReason = reason;
    try { decodedReason = decodeURIComponent(reason); } catch { /* keep raw */ }
    const byFold = decodedReason.includes('弃牌');
    const settleDealer = String(settle?.dealer ?? '');
    const revealedHole = !byFold && settleDealer && settleDealer !== 'none' ? settleDealer.split(',') : null;
    const board = settle?.board ?? kv.board;
    return { state: 'active', snapshot: { ...base, game: 'holdem', phase: settle ? 'idle' : kv.street === 'showdown' ? 'runout' : (kv.street ?? 'idle'),
      round: session.settledHand?.round ?? session.handsTotal + 1, button: kv.button === 'player' ? 'player' : 'ai',
      toAct: settle || !kv.turn ? null : kv.turn === 'you' ? 'player' : 'ai',
      winner: settle?.result === 'player' ? 'player' : settle?.result === 'bank' ? 'ai' : settle?.result === 'push' ? 'split' : null,
      revealHole: Boolean(revealedHole), byFold,
      blinds: { sb: Math.max(1, Math.floor(ctx.holdemBlind / 2)), bb: ctx.holdemBlind }, streetCap: ctx.maxBet,
      currentBet: myStreet + toCall, minRaise: Number(kv.minRaise ?? 0), pot: Number(kv.pot ?? 0), community: board && board !== 'none' ? board.split(',') : [],
      playerCards: holeCards, aiCards: revealedHole, aiHoleCount: revealedHole ? 0 : (kv.street && kv.street !== 'idle' ? 2 : 0),
      playerStreet: myStreet, aiStreet: oppStreet, playerCommitted: Number(kv.myCommitted ?? 0), aiCommitted: Number(kv.oppCommitted ?? 0),
      playerFolded: kv.myFolded === 'true', aiFolded: kv.oppFolded === 'true', playerAllIn: kv.myAllIn === 'true', aiAllIn: kv.oppAllIn === 'true',
      lastHoldem: null, holdemHistory: [] } };
  }
  const st = hd.state;
  const mySide: 'bank' | 'player' = iAmBank ? 'bank' : 'player';
  const myCards = mySide === 'bank' ? st.hole.bank : st.hole.player;
  const peerCards = mySide === 'bank' ? st.hole.player : st.hole.bank;
  const mySeat = mySide === 'bank' ? st.seats.bank : st.seats.player;
  const peerSeat = mySide === 'bank' ? st.seats.player : st.seats.bank;
  const settle = hd.lastSettle;
  const reveal = st.done && st.street === 'showdown';
  const winner = !settle ? null : settle.winner === 'push' ? 'split' : settle.winner === mySide ? 'player' : 'ai';
  return { state: 'active', snapshot: { ...base, game: 'holdem', phase: st.done ? 'idle' : st.street === 'showdown' ? 'runout' : st.street,
    round: session.settledHand?.round ?? (st.done ? Math.max(1, session.handsTotal) : session.handsTotal + 1), button: st.button === mySide ? 'player' : 'ai',
    toAct: !st.done && st.turn ? (st.turn === mySide ? 'player' : 'ai') : null, winner, revealHole: reveal, byFold: settle?.reason.includes('弃牌') ?? false,
    blinds: { sb: Math.max(1, Math.floor(ctx.holdemBlind / 2)), bb: ctx.holdemBlind }, streetCap: ctx.maxBet, currentBet: st.currentBet,
    minRaise: st.minRaise, pot: st.pot, community: st.community.map(formatCard), playerCards: myCards.map(formatCard),
    aiCards: reveal ? peerCards.map(formatCard) : null, aiHoleCount: peerCards.length, playerCommitted: mySeat.committed, aiCommitted: peerSeat.committed,
    playerStreet: mySeat.street, aiStreet: peerSeat.street, playerFolded: mySeat.folded, aiFolded: peerSeat.folded,
    playerAllIn: mySeat.allIn, aiAllIn: peerSeat.allIn, lastHoldem: null, holdemHistory: [] } };
}
