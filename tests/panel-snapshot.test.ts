import { describe, expect, it } from 'vitest';
import { CASINO_DEFAULTS } from '../src/config.ts';
import { ibNewState, ibView } from '../src/item-blackjack.ts';
import { buildPanelSnapshot } from '../src/panel-snapshot.ts';
import { newBlackjackState, newOldMaidState, newTable } from '../src/table.ts';

const snapshotFor = (table: ReturnType<typeof newTable>) =>
  buildPanelSnapshot(table, CASINO_DEFAULTS, [], [], { sb: 5, bb: 10 }, 0);

describe('panel snapshot mapping', () => {
  it('保留桌面版本，亮牌前不公开经典 21 点庄家总点', () => {
    const table = newTable(CASINO_DEFAULTS.startChips);
    table.version = 7;
    table.game = 'blackjack';
    const bj = table.blackjack = newBlackjackState('dealer');
    bj.dealerCards = [{ rank: 10, suit: 0 }, { rank: 1, suit: 1 }];
    expect(snapshotFor(table)).toMatchObject({ version: 7, dealerVisibleTotal: 10, dealerTotal: null, holeCount: 1 });
    bj.holeRevealed = true;
    expect(snapshotFor(table)).toMatchObject({ dealerTotal: 21, holeCount: 0 });
  });

  it('抽鬼牌挂起到大厅后也只在终局公开藏牌', () => {
    const table = newTable(CASINO_DEFAULTS.startChips);
    const om = table.oldmaid = newOldMaidState();
    om.hiddenCard = { rank: 7, suit: 0 };
    expect(snapshotFor(table).oldmaid?.hiddenCard).toBeNull();
    table.game = 'oldmaid';
    expect(snapshotFor(table).hiddenCard).toBeNull();
    om.winner = 'player';
    const revealed = snapshotFor(table).hiddenCard;
    expect(revealed).toEqual(expect.any(String));
    table.game = null;
    expect(snapshotFor(table).oldmaid?.hiddenCard).toBe(revealed);
  });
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
  it('道具公开陈列:面板与 AI 状态对称地看到对方手上的道具', () => {
    const table = newTable(CASINO_DEFAULTS.startChips);
    table.game = 'itemb';
    table.itemBlackjack = ibNewState(CASINO_DEFAULTS.startChips, () => 0);
    table.itemBlackjack.player.items = ['fog'];
    table.itemBlackjack.ai.items = ['hat', 'goldchip'];
    const snapshot = snapshotFor(table);
    expect(snapshot.myItems).toEqual(['fog']);
    expect(snapshot.oppItems).toEqual(['hat', 'goldchip']);
    expect(snapshot.oppItemCount).toBe(2);
  });
});
