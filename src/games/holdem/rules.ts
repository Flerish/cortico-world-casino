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
  toCall: number;
  minTo: number;
  allInTarget: number;
  maxTo: number;
  canCheck: boolean;
  canCall: boolean;
  canBet: boolean;
  canRaise: boolean;
  shortAllIn: boolean;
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

  return {
    toCall,
    minTo,
    allInTarget,
    maxTo,
    canCheck: toCall === 0,
    canCall: toCall > 0,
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
  if (kind === 'bet') {
    if (amount > streetCap) return 'over-cap';
    if (amount > available) return 'over-balance';
    if (amount < minTo && amount < available) return 'too-small';
    return null;
  }
  if (amount > streetCap) return 'over-cap';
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
