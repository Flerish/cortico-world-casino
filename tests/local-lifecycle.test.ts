import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { CASINO_DEFAULTS } from '../src/config.ts';
import { ibNewState } from '../src/item-blackjack.ts';
import { loadMatches } from '../src/matches.ts';
import { loadTable, saveTable } from '../src/table-store.ts';
import { newBlackjackState, newHanafudaState, newHoldemState, newOldMaidState, newTable } from '../src/table.ts';
import { CasinoWorld } from '../src/world.ts';
import { FakeHost } from './helpers/fake-host.ts';

it('按原顺序列出挂起局，续局与重开共用挂起资格，抽鬼牌按胜场归档', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'casino-local-lifecycle-'));
  const chips = CASINO_DEFAULTS.startChips;
  const world = new CasinoWorld({ cfg: { ...CASINO_DEFAULTS, dealDelayMs: 0 }, dataDir, botDir: dataDir, timezone: 'UTC' });
  const invoke = world.webUi().invoke!;
  const act = (action: string, game: string) => invoke('table', 'action', [{ action, game }]);
  try {
    const table = newTable(chips);
    table.blackjack = newBlackjackState('dealer');
    table.oldmaid = Object.assign(newOldMaidState(), { score: { ai: 2, player: 1 } });
    table.holdem = newHoldemState('player');
    table.hanafuda = newHanafudaState('player');
    table.itemBlackjack = ibNewState(chips, () => 0.5);
    table.gameSeats.holdem = { ai: { ...table.ai, chips: 321 }, player: { ...table.player, chips: 654 } };
    saveTable(dataDir, table);
    await world.start(new FakeHost());

    await expect(invoke('table', 'state', [])).resolves.toMatchObject({ pausedGames: ['blackjack', 'oldmaid', 'holdem', 'hanafuda', 'itemb'] });
    await expect(act('resume', 'holdem')).resolves.toMatchObject({ game: 'holdem', pausedGames: ['blackjack', 'oldmaid', 'hanafuda', 'itemb'] });
    expect(loadTable(dataDir)).toMatchObject({ ai: { chips: 321 }, player: { chips: 654 }, seatsOwner: 'holdem' });
    await act('leave', 'holdem');
    await act('newgame', 'oldmaid');

    expect(loadMatches(dataDir)).toMatchObject([{ rounds: 3, aiChips: chips, playerChips: chips, winner: 'ai' }]);
    expect(loadTable(dataDir)).toMatchObject({ game: 'oldmaid', holdem: table.holdem, gameSeats: { holdem: table.gameSeats.holdem } });
  } finally {
    await world.stop();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
