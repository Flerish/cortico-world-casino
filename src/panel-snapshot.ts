import { formatCard, handValue } from './cards.ts';
import type { CasinoConfigSection } from './config.ts';
import { evaluateYaku, hanafudaPayout, hanafudaCardKey, hanafudaCardName, hanafudaVisibleReveal, isKikuKasutori, YAKU_PRESET_FUDAWIKI, YAKU_PRESET_NINTENDO } from './hanafuda.ts';
import { ibView } from './item-blackjack.ts';
import type { MatchRecord } from './matches.ts';
import type { PanelSnapshot } from './panel-types.ts';
import { formatHand, type HanafudaCollect, type SeatState, type TableState } from './table.ts';

export function buildPanelSnapshot(
  state: TableState,
  cfg: CasinoConfigSection,
  matches: MatchRecord[],
  pausedGames: NonNullable<PanelSnapshot['pausedGames']>,
  blinds: { sb: number; bb: number },
  matchedPot: number,
): PanelSnapshot {
  const seatView = (seat: SeatState) => ({
    chips: seat.chips,
    wins: seat.wins,
    losses: seat.losses,
    pushes: seat.pushes,
    net: seat.net,
    bankruptcies: seat.bankruptcies,
  });
  const base = {
    version: state.version,
    game: state.game,
    pausedGames: pausedGames,
    /** 各游戏自己的筹码(挂起局的存档;筹码按游戏分开计)。 */
    gameChips: {
      blackjack: state.gameSeats.blackjack && { ai: state.gameSeats.blackjack.ai.chips, player: state.gameSeats.blackjack.player.chips },
      holdem: state.gameSeats.holdem && { ai: state.gameSeats.holdem.ai.chips, player: state.gameSeats.holdem.player.chips },
      hanafuda: state.gameSeats.hanafuda && { ai: state.gameSeats.hanafuda.ai.chips, player: state.gameSeats.hanafuda.player.chips },
      itemb: state.gameSeats.itemb && { ai: state.gameSeats.itemb.ai.chips, player: state.gameSeats.itemb.player.chips },
    },
    ai: seatView(state.ai),
    player: seatView(state.player),
    minBet: cfg.minBet,
    maxBet: cfg.maxBet,
    startChips: cfg.startChips,
    dealerHitsSoft17: cfg.dealerHitsSoft17,
    /** 花札役分的流派值(役种表浮层显示用;按配置现算)。 */
    hanafudaScores: {
      five: cfg.hanafudaNintendo ? YAKU_PRESET_NINTENDO.fiveLight : YAKU_PRESET_FUDAWIKI.fiveLight,
      four: cfg.hanafudaNintendo ? YAKU_PRESET_NINTENDO.fourLight : YAKU_PRESET_FUDAWIKI.fourLight,
      three: cfg.hanafudaNintendo ? YAKU_PRESET_NINTENDO.threeLight : YAKU_PRESET_FUDAWIKI.threeLight,
    },
    matches: matches,
  };
  if (state.game === 'blackjack' && state.blackjack) {
    const bj = state.blackjack;
    const dealerVisible = bj.holeRevealed ? bj.dealerCards : bj.dealerCards.slice(0, 1);
    return {
      ...base,
      game: 'blackjack',
      phase: bj.phase,
      round: bj.round,
      aiRole: bj.aiRole,
      bet: bj.bet,
      insurance: bj.insurance,
      holeRevealed: bj.holeRevealed,
      dealerActing: bj.dealerActing,
      hands: bj.hands.map((hand, i) => ({
        cards: formatHand(hand.cards),
        total: hand.cards.length ? handValue(hand.cards).total : null,
        bet: hand.bet,
        doubled: hand.doubled,
        outcome: hand.outcome,
        active: i === bj.activeHand && bj.hands.some((h) => !h.stood),
      })),
      activeHand: bj.activeHand,
      dealerCards: formatHand(dealerVisible),
      dealerVisibleTotal: dealerVisible.length ? handValue(dealerVisible).total : null,
      dealerTotal: bj.holeRevealed && bj.dealerCards.length ? handValue(bj.dealerCards).total : null,
      holeCount: bj.dealerCards.length - dealerVisible.length,
      lastResult: bj.history[0] ?? null,
      history: bj.history.slice(0, 10),
    };
  }
  if (state.game === 'oldmaid' && state.oldmaid) {
    const om = state.oldmaid;
    return {
      ...base,
      game: 'oldmaid',
      turnOwner: om.turnOwner,
      winner: om.winner,
      playerCards: formatHand(om.playerHand),
      playerHandCount: om.playerHand.length,
      aiHandCount: om.aiHand.length,
      discardPairs: om.discards.length,
      lastDiscards: om.discards.slice(-3).map((pair) => formatHand(pair)),
      score: om.score,
      // 泄底原则:开局藏的牌只在终局亮出。
      hiddenCard: om.winner ? (om.hiddenCard ? formatCard(om.hiddenCard) : null) : null,
      oldmaidPlays: om.plays ?? 0,
      oldmaidHistory: om.history.slice(0, 10),
    };
  }
  if (state.game === 'holdem' && state.holdem) {
    const h = state.holdem;
    const { sb, bb } = blinds;
    return {
      ...base,
      game: 'holdem',
      phase: h.phase,
      round: h.round,
      button: h.button,
      toAct: h.toAct,
      winner: h.winner,
      revealHole: h.revealHole,
      byFold: h.byFold,
      blinds: { sb, bb },
      streetCap: cfg.maxBet,
      currentBet: h.currentBet,
      minRaise: h.minRaise,
      pot: matchedPot,
      potUncalled: h.ai.committed + h.player.committed - matchedPot,
      handLimit: h.handLimit ?? null,
      matchOver: Boolean(h.matchOver),
      playerStreet: h.player.street,
      aiStreet: h.ai.street,
      community: formatHand(h.community),
      playerCards: formatHand(h.player.cards),
      aiCards: h.revealHole ? formatHand(h.ai.cards) : null,
      aiHoleCount: h.ai.cards.length,
      aiCommitted: h.ai.committed,
      playerCommitted: h.player.committed,
      aiFolded: h.ai.folded,
      playerFolded: h.player.folded,
      aiAllIn: h.ai.allIn,
      playerAllIn: h.player.allIn,
      lastHoldem: h.history[0] ?? null,
      holdemHistory: h.history.slice(0, 10),
    };
  }
  if (state.game === 'itemb' && state.itemBlackjack) {
    const ib = state.itemBlackjack;
    const pv = ibView(ib, 'player');
    return {
      ...base,
      game: 'itemb',
      round: pv.round,
      phase: pv.phase,
      banker: pv.banker,
      baseBet: pv.baseBet,
      pot: pv.pot,
      carryOver: pv.carryOver,
      revealed: pv.revealed,
      aiChips: pv.aiChips,
      playerChips: pv.playerChips,
      ibAiCards: pv.aiCards,
      ibPlayerCards: pv.playerCards,
      ibMyTotal: pv.myTotal,
      ibMySoft: pv.mySoft,
      myItems: pv.myItems,
      oppItemCount: pv.oppItemCount,
      // 道具全程公开陈列(设计草案):AI 状态与面板对称,双方都看得到对方手上的道具。
      oppItems: pv.oppItems,
      offers: pv.offers,
      glueChoices: pv.glueChoices,
      raise: pv.raise,
      waitingFor: pv.waitingFor,
      itembLastResult: pv.lastResult,
      itembHistory: pv.history,
      publicLog: pv.publicLog,
      privateReceipts: pv.privateReceipts,
    };
  }
  if (state.game === 'hanafuda' && state.hanafuda) {
    const h = state.hanafuda;
    const reveal = hanafudaVisibleReveal(h);
    const c = h.playerCollect;
    const yaku = evaluateYaku([...c.light, ...c.tane, ...c.tan, ...c.kasu],
      cfg.hanafudaNintendo ? YAKU_PRESET_NINTENDO : YAKU_PRESET_FUDAWIKI);
    // 花札手牌对 AI 是公开的(它自己的),对主人的快照只发主人的手牌;收集区双方公开。
    // 菊上杯(9♥)归在种区收纳,却按粕计一张(双属性)——粕列补一条"兼粕",否则面板显示粕 9 张、
    // 役分却已按 10 张成立粕役,玩家会看不懂。
    const collectView = (c: HanafudaCollect) => ({
      light: c.light.map((x) => hanafudaCardName(x.rank, x.suit)),
      tane: c.tane.map((x) => hanafudaCardName(x.rank, x.suit)),
      tan: c.tan.map((x) => hanafudaCardName(x.rank, x.suit)),
      kasu: [...c.kasu.map((x) => hanafudaCardName(x.rank, x.suit)), ...c.tane.filter(isKikuKasutori).map(() => '菊上杯(兼粕)')],
    });
    return {
      ...base,
      game: 'hanafuda',
      phase: h.phase,
      round: h.round,
      roundsTotal: cfg.hanafudaRounds,
      turnOwner: h.turnOwner,
      matchOver: h.matchOver,
      finalWinner: h.finalWinner,
      winner: h.winner,
      fieldCards: h.field.map((x) => ({ r: x.rank, s: x.suit, id: x.id })),
      handCards: h.playerHand.map((x) => ({ r: x.rank, s: x.suit, id: x.id })),
      aiHandCount: h.aiHand.length,
      deckCount: h.deck.length,
      aiCollect: collectView(h.aiCollect),
      playerCollect: collectView(h.playerCollect),
      aiScore: h.aiScore,
      playerScore: h.playerScore,
      matchScores: h.matchScores,
      aiKoikoi: h.aiKoikoi,
      playerKoikoi: h.playerKoikoi,
      pickOwner: h.pickOwner,
      hanafudaPickKeys: h.pickOwner ? h.pickCards.map(hanafudaCardKey) : [],
      hanafudaLastReveal: reveal ? { ...reveal, card: { r: reveal.card.rank, s: reveal.card.suit, id: reveal.card.id } } : undefined,
      newYaku: h.newYaku,
      hanafudaHits: yaku.hits,
      stopPreview: !h.matchOver && h.phase === 'decide' && h.turnOwner === 'player'
        ? hanafudaPayout(yaku.total, cfg.hanafudaSevenDouble, h.aiKoikoi) : undefined,
      hanafudaHistory: h.history.slice(0, 10),
    };
  }
  // 空桌,或刚结束的对局(牌面留在桌上)。
  const endedOldMaid = state.oldmaid;
  const endedBlackjack = state.blackjack;
  return {
    ...base,
    game: null,
    phase: 'idle',
    blackjack: endedBlackjack
      ? { round: endedBlackjack.round, history: endedBlackjack.history.slice(0, 10) }
      : null,
    oldmaid: endedOldMaid
      ? { winner: endedOldMaid.winner, score: endedOldMaid.score, playerCards: formatHand(endedOldMaid.playerHand), aiHandCount: endedOldMaid.aiHand.length, discards: endedOldMaid.discards.slice(-3).map((pair) => formatHand(pair)), hiddenCard: endedOldMaid.winner && endedOldMaid.hiddenCard ? formatCard(endedOldMaid.hiddenCard) : null, history: endedOldMaid.history.slice(0, 10) }
      : null,
  };
}
