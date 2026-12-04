import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newBlackjackState, newTable } from '../src/table.ts';
import { loadTable, saveTable } from '../src/table-store.ts';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'casino-store-test-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('table store recovery', () => {
  it('distinguishes first start from a broken primary and leaves both files in place', () => {
    expect(loadTable(dir)).toBeNull();
    const main = join(dir, 'casino-table.json');
    const tmp = `${main}.tmp`;
    const candidate = JSON.stringify(newTable(600));
    writeFileSync(tmp, candidate);
    expect(loadTable(dir)?.player.chips).toBe(600);
    writeFileSync(main, '{');
    expect(() => loadTable(dir)).toThrow('原文件未修改');
    expect(readFileSync(main, 'utf8')).toBe('{');
    expect(readFileSync(tmp, 'utf8')).toBe(candidate);
  });

  it('prefers the committed file to an uncommitted temporary candidate', () => {
    saveTable(dir, newTable(350));
    writeFileSync(join(dir, 'casino-table.json.tmp'), JSON.stringify(newTable(600)));
    expect(loadTable(dir)?.player.chips).toBe(350);
  });

  it('fills missing slots and preserves the suspended blackjack account in one migration', () => {
    const { hanafuda, itemBlackjack, gameSeats, seatsOwner, ...legacy } = newTable(700);
    legacy.player.chips = 423;
    legacy.player.wins = 5;
    legacy.blackjack = newBlackjackState('dealer');
    writeFileSync(join(dir, 'casino-table.json'), JSON.stringify(legacy));
    const loaded = loadTable(dir);
    expect(loaded?.hanafuda).toBeNull();
    expect(loaded?.itemBlackjack).toBeNull();
    expect(loaded?.seatsOwner).toBe('blackjack');
    expect(loaded?.gameSeats.blackjack?.player).toMatchObject({ chips: 423, wins: 5 });
  });
});
