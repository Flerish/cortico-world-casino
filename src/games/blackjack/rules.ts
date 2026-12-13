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
