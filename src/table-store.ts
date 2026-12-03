/** 桌面状态的文件存取与旧存档迁移。状态模型本身留在 table.ts。 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ItemBlackjackState } from './item-blackjack.ts';
import type {
  BlackjackState,
  HanafudaState,
  HoldemState,
  OldMaidState,
  TableState,
} from './table.ts';

/** 0.5.x 的平面存档结构(没有 blackjack / oldmaid / holdem / hanafuda 子对象键)。 */
type LegacyTableState = Omit<TableState, 'blackjack' | 'oldmaid' | 'holdem' | 'hanafuda' | 'itemb' | 'itemBlackjack' | 'gameSeats' | 'seatsOwner'> & {
  itemBlackjack?: ItemBlackjackState | null;
  blackjack?: BlackjackState;
  oldmaid?: OldMaidState;
  holdem?: HoldemState;
  hanafuda?: HanafudaState;
  gameSeats?: TableState['gameSeats'];
  seatsOwner?: TableState['seatsOwner'];
};

/** 读桌面存档;损坏、不存在或形状对不上(旧版本)时返回 null,由调用方决定开新桌。 */
export function loadTable(dataDir: string): TableState | null {
  const file = join(dataDir, 'casino-table.json');
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as LegacyTableState;
    if (typeof parsed?.version !== 'number' || !parsed.ai || !parsed.player || !('game' in parsed)) return null;
    // 0.5.x 旧存档没有 blackjack/oldmaid 子对象:保留筹码与战绩,清桌重开(进行中的旧局作废)。
    // 注意判定 undefined 而非真值——新格式空桌时子对象本来就是 null。
    if (parsed.blackjack === undefined || parsed.oldmaid === undefined) {
      return {
        version: parsed.version,
        game: null,
        blackjack: null,
        oldmaid: null,
        holdem: null,
        hanafuda: null,
        itemBlackjack: null,
        ai: parsed.ai,
        player: parsed.player,
        shoe: Array.isArray(parsed.shoe) ? parsed.shoe : [],
        drawn: typeof parsed.drawn === 'number' ? parsed.drawn : 0,
        gameSeats: {},
        seatsOwner: null,
      };
    }
    // 0.6.x 存档没有 holdem 子对象(0.6.2 及更早):补 null 键,其余原样保留。
    if (parsed.holdem === undefined) {
      return { ...(parsed as TableState), holdem: null, hanafuda: null, itemBlackjack: null, gameSeats: {}, seatsOwner: null };
    }
    // 0.7.x ~ 1.0.5 存档没有 hanafuda 子对象:补 null 键。
    if (parsed.hanafuda === undefined) {
      return { ...(parsed as TableState), hanafuda: null, itemBlackjack: null };
    }
    // 0.7.0 开发档没有 gameSeats(筹码当时全局共享):把全局座位回填给挂起的筹码游戏。
    if (parsed.gameSeats === undefined) {
      const seats = { ai: parsed.ai, player: parsed.player };
      const gameSeats: TableState['gameSeats'] = {};
      if (parsed.blackjack) gameSeats.blackjack = seats;
      if (parsed.holdem) gameSeats.holdem = seats;
      return {
        ...(parsed as TableState),
        gameSeats,
        seatsOwner: parsed.blackjack ? 'blackjack' : parsed.holdem ? 'holdem' : null,
      };
    }
    return parsed as TableState;
  } catch {
    return null;
  }
}

/** 原子写入当前桌面状态。 */
export function saveTable(dataDir: string, state: TableState): void {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, 'casino-table.json');
  const tmp = `${file}.tmp`;
  state.version++;
  writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  renameSync(tmp, file);
}
