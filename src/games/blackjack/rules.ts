export type BlackjackOutcome = 'win' | 'lose' | 'push' | 'blackjack' | 'bust' | 'surrender';

export interface BlackjackHandResultInput {
  playerTotal: number;
  playerNatural: boolean;
  fromSplit: boolean;
  dealerTotal: number;
  dealerNatural: boolean;
  bet: number;
  initialOutcome?: BlackjackOutcome | null;
}

export interface BlackjackHandResult {
  outcome: BlackjackOutcome;
  delta: number;
}

export type BlackjackPlayerAction = 'double' | 'split' | 'surrender';
export type BlackjackInsuranceError = 'invalid-amount' | 'over-limit' | 'over-balance';
export type BlackjackOpeningDisposition = 'settle' | 'insurance' | 'player-action';
export type BlackjackBetError = 'invalid-amount' | 'under-minimum' | 'over-maximum' | 'over-balance';

export function blackjackBetError(amount: number, minBet: number, maxBet: number, availableChips: number): BlackjackBetError | null {
  if (!Number.isFinite(amount)) return 'invalid-amount';
  if (amount < minBet) return 'under-minimum';
  if (amount > maxBet) return 'over-maximum';
  if (amount > availableChips) return 'over-balance';
  return null;
}

export function blackjackOpeningDisposition(playerNatural: boolean, dealerUpRank: number, dealerNatural: boolean): BlackjackOpeningDisposition {
  if (playerNatural || (dealerUpRank > 9 && dealerNatural)) return 'settle';
  if (dealerUpRank === 1) return 'insurance';
  return 'player-action';
}

export function blackjackInsuranceError(amount: number, bet: number, availableChips: number): BlackjackInsuranceError | null {
  if (!Number.isFinite(amount) || amount < 0) return 'invalid-amount';
  if (amount > Math.floor(bet / 2)) return 'over-limit';
  if (amount > availableChips) return 'over-balance';
  return null;
}

export type BlackjackActionError =
  | 'double-two-cards-only'
  | 'double-over-max'
  | 'double-over-balance'
  | 'split-once-only'
  | 'split-two-cards-only'
  | 'split-same-rank'
  | 'split-over-limits'
  | 'surrender-fresh-only';

export interface BlackjackActionCheckInput {
  action: BlackjackPlayerAction;
  cards: readonly { rank: number }[];
  bet: number;
  handCount: number;
  fromSplit: boolean;
  maxBet: number;
  availableChips: number;
  otherHandBets?: number;
}

/** Validate one optional player action without changing the hand or chip ledger. */
export function blackjackActionError(input: BlackjackActionCheckInput): BlackjackActionError | null {
  if (input.action === 'double') {
    if (input.cards.length !== 2) return 'double-two-cards-only';
    const doubledBet = input.bet * 2;
    if (doubledBet > input.maxBet) return 'double-over-max';
    if (doubledBet + (input.otherHandBets ?? 0) > input.availableChips) return 'double-over-balance';
    return null;
  }
  if (input.action === 'split') {
    if (input.handCount > 1) return 'split-once-only';
    if (input.cards.length !== 2) return 'split-two-cards-only';
    if (input.cards[0]!.rank !== input.cards[1]!.rank) return 'split-same-rank';
    if (input.bet * 2 > input.maxBet * 2 || input.bet * 2 > input.availableChips) return 'split-over-limits';
    return null;
  }
  if (input.handCount > 1 || input.cards.length !== 2 || input.fromSplit) return 'surrender-fresh-only';
  return null;
}

/** Resolve one classic blackjack hand without mutating the table or chip ledger. */
export function blackjackHandResult(input: BlackjackHandResultInput): BlackjackHandResult {
  let outcome = input.initialOutcome ?? 'push';
  if (outcome !== 'surrender') {
    if (input.playerTotal > 21) outcome = 'bust';
    else if (input.dealerTotal > 21) outcome = 'win';
    else if (input.playerNatural && !input.fromSplit && !input.dealerNatural) outcome = 'blackjack';
    else if (input.dealerNatural && !(input.playerNatural && !input.fromSplit)) outcome = 'lose';
    else if (input.playerTotal > input.dealerTotal) outcome = 'win';
    else if (input.playerTotal < input.dealerTotal) outcome = 'lose';
    else outcome = 'push';
  }

  const delta = outcome === 'surrender' ? -Math.floor(input.bet / 2)
    : outcome === 'bust' || outcome === 'lose' ? -input.bet
      : outcome === 'blackjack' ? Math.round(input.bet * 1.5)
        : outcome === 'win' ? input.bet
          : 0;
  return { outcome, delta };
}
