import { describe, expect, it } from 'vitest';
import { CASINO_DEFAULTS } from '../src/config.ts';
import { ibNewState, ibView } from '../src/item-blackjack.ts';
import { buildPanelSnapshot } from '../src/panel-snapshot.ts';
import { newTable } from '../src/table.ts';

describe('panel snapshot mapping', () => {
  it('keeps Item Blackjack cards and results on its dedicated fields', () => {
    const table = newTable(CASINO_DEFAULTS.startChips);
    table.game = 'itemb';
    table.itemBlackjack = ibNewState(CASINO_DEFAULTS.startChips, () => 0);
    const view = ibView(table.itemBlackjack, 'player');

    const snapshot = buildPanelSnapshot(table, CASINO_DEFAULTS, [], [], { sb: 5, bb: 10 }, 0);

    expect(snapshot.ibAiCards).toEqual(view.aiCards);
    expect(snapshot.ibPlayerCards).toEqual(view.playerCards);
    expect(snapshot.itembLastResult).toEqual(view.lastResult);
    expect(snapshot.itembHistory).toEqual(view.history);
  });
});
