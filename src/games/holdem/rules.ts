/** Two-seat Texas Hold'em arithmetic shared by local, remote and browser views. */

export interface HoldemBettingInput {
  currentBet: number;
  street: number;
  available: number;
  bigBlind: number;
  minRaise: number;
  streetCap: number;
  opponentAllIn?: boolean;
}

export interface HoldemBettingRange {
  /** Difference before applying the stack limit, and actual call payment. */
  toCall: number;
  callPay: number;
  callAllIn: boolean;
  wager: 'bet' | 'raise' | null;
  closed: 'opponent' | 'stack' | 'cap' | 'minimum' | null;
  minTo: number;
  allInTarget: number;
  maxTo: number;
  canCheck: boolean;
  canCall: boolean;
  canBet: boolean;
  canRaise: boolean;
  shortAllIn: boolean;
}

export interface HoldemScaleInput extends HoldemBettingInput {
  committed: number;
  opponentCommitted: number;
  opponentAvailable: number;
}

const POT_FRACTIONS = [['1/3', 1 / 3], ['1/2', 1 / 2], ['2/3', 2 / 3], ['1', 1]] as const;

export interface HoldemScaleReference {
  callPay: number;
  potBeforeCall: number;
  breakEvenEquity: number | null;
  effectiveStackAfterCall: number;
  sprAfterCall: number;
  wager: HoldemBettingRange['wager'];
  examples: { fraction: typeof POT_FRACTIONS[number][0]; amount: number; additional: number }[];
}

/** Actor's view only. Ignore incomplete/inconsistent snapshots rather than guessing. */
export function holdemScaleReference(input: HoldemScaleInput, range = holdemBettingRange(input)): HoldemScaleReference | null {
  const { committed, opponentCommitted, currentBet, street, available, opponentAvailable, bigBlind, minRaise, streetCap } = input;
  if (![committed, opponentCommitted, currentBet, street, available, opponentAvailable, bigBlind, minRaise, streetCap]
    .every(n => Number.isFinite(n) && n >= 0)) return null;
  // The previous streets are matched in heads-up. Allow floating-point residue in chip balances.
  if (available <= 0 || bigBlind <= 0 || minRaise <= 0 || committed < street || street > currentBet
    || Math.abs(opponentCommitted - committed - range.toCall) > 1e-9) return null;
  const { callPay, wager } = range;
  // Excess chips on the higher side are returned, not part of the price being offered.
  const potAfterCall = 2 * Math.min(committed + callPay, opponentCommitted);
  if (!Number.isFinite(potAfterCall) || potAfterCall <= 0) return null;
  const effectiveStackAfterCall = Math.min(available - callPay, opponentAvailable);
  const examples: HoldemScaleReference['examples'] = [];
  if (wager) {
    for (const [fraction, multiplier] of POT_FRACTIONS) {
      const increment = Math.round(potAfterCall * multiplier);
      if (increment <= 0) continue;
      const amount = wager === 'raise' ? currentBet + increment : increment;
      if (holdemWagerError({ kind: wager, amount, currentBet, street, available, streetCap,
        minTo: range.minTo, allInTarget: range.allInTarget, shortAllIn: range.shortAllIn }) === null) {
        examples.push({ fraction, amount, additional: wager === 'raise' ? amount - street : amount });
      }
    }
  }
  return {
    callPay, potBeforeCall: potAfterCall - callPay,
    breakEvenEquity: callPay > 0 ? callPay / potAfterCall : null,
    effectiveStackAfterCall, sprAfterCall: effectiveStackAfterCall / potAfterCall, wager, examples,
  };
}

/** Compute legal monetary bounds. `available` is remaining chips in either accounting model. */
export function holdemBettingRange(input: HoldemBettingInput): HoldemBettingRange {
  const currentBet = Math.max(0, input.currentBet);
  const street = Math.max(0, input.street);
  const available = Math.max(0, input.available);
  const cap = input.streetCap > 0 ? input.streetCap : Infinity;
  const toCall = Math.max(0, currentBet - street);
  const allInTarget = street + available;
  const maxTo = Math.min(cap, allInTarget);
  const minTo = currentBet > 0
    ? currentBet + Math.max(0, input.minRaise)
    : Math.max(0, input.bigBlind);
  const raiseOpen = input.opponentAllIn !== true && maxTo > currentBet;
  const canRaise = raiseOpen && maxTo >= minTo;
  const shortAllIn = raiseOpen && !canRaise && allInTarget > currentBet && allInTarget < minTo && allInTarget <= cap;

  const wager = canRaise || shortAllIn ? (currentBet === 0 ? 'bet' : 'raise') : null;
  return {
    toCall,
    callPay: Math.min(toCall, available),
    callAllIn: toCall > 0 && available <= toCall,
    wager,
    closed: wager ? null : input.opponentAllIn ? 'opponent' : currentBet >= cap ? 'cap'
      : allInTarget <= currentBet ? 'stack' : 'minimum',
    minTo,
    allInTarget,
    maxTo,
    canCheck: toCall === 0 && !input.opponentAllIn,
    canCall: toCall > 0 && available > 0,
    canBet: currentBet === 0 && canRaise,
    canRaise: currentBet > 0 && canRaise,
    shortAllIn,
  };
}

export type HoldemWagerError = 'invalid' | 'over-cap' | 'over-balance' | 'too-small' | 'not-above-current';

export interface HoldemWagerInput {
  kind: 'bet' | 'raise';
  amount: number;
  currentBet: number;
  street: number;
  available: number;
  minTo: number;
  allInTarget: number;
  streetCap: number;
  shortAllIn: boolean;
}

/** Validate a bet or raise target without touching a game's chip ledger. */
export function holdemWagerError(input: HoldemWagerInput): HoldemWagerError | null {
  const { kind, amount, currentBet, street, available, minTo, allInTarget, streetCap, shortAllIn } = input;
  if (!Number.isSafeInteger(amount) || amount <= 0) return 'invalid';
  if (streetCap > 0 && amount > streetCap) return 'over-cap';
  if (kind === 'bet') {
    if (amount > available) return 'over-balance';
    if (amount < minTo && amount < available) return 'too-small';
    return null;
  }
  if (amount > street + available) return 'over-balance';
  if (amount <= currentBet) return 'not-above-current';
  if (amount < minTo && !(shortAllIn && amount === allInTarget)) return 'too-small';
  return null;
}

export interface HeadsUpSettlement {
  matched: number;
  pot: number;
  refundA: number;
  refundB: number;
  deltaA: number;
  deltaB: number;
}

/** Calculate the contested pot, uncalled returns and net transfer for a two-player hand. */
export function holdemSettlement(
  committedA: number,
  committedB: number,
  winner: 'a' | 'b' | 'push',
): HeadsUpSettlement {
  const matched = Math.max(0, Math.min(committedA, committedB));
  const deltaA = winner === 'push' || matched === 0 ? 0 : winner === 'a' ? matched : -matched;
  return {
    matched,
    pot: matched * 2,
    refundA: Math.max(0, committedA - matched),
    refundB: Math.max(0, committedB - matched),
    deltaA,
    deltaB: deltaA === 0 ? 0 : -deltaA,
  };
}

/** Resolve the displayed matched pot, retaining the local pre-action blind display rule. */
export function holdemDisplayedPot(input: {
  committedA: number;
  committedB: number;
  streetA: number;
  streetB: number;
  actedA: boolean;
  actedB: boolean;
  allInA: boolean;
  allInB: boolean;
}): number {
  const total = input.committedA + input.committedB;
  const high = Math.max(input.streetA, input.streetB);
  const owed = high - Math.min(input.streetA, input.streetB);
  if (owed <= 0) return total;
  const highIsA = input.streetA >= input.streetB;
  const highActed = highIsA ? input.actedA : input.actedB;
  const lowAllIn = highIsA ? input.allInB : input.allInA;
  return total - (highActed || lowAllIn ? owed : 0);
}
