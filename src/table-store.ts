/** 桌面状态的文件存取与旧存档迁移。状态模型本身留在 table.ts。 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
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

function readCandidate(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** 只有主档和临时档都不存在才返回 null。主档损坏时保留文件并停止加载。 */
export function loadTable(dataDir: string): TableState | null {
  const main = join(dataDir, 'casino-table.json');
  let file = main;
  try {
    let contents = readCandidate(main);
    if (contents === null) {
      file = `${main}.tmp`;
      contents = readCandidate(file);
    }
    if (contents === null) return null;
    const parsed = JSON.parse(contents) as LegacyTableState;
    if (!Number.isSafeInteger(parsed?.version) || !Number.isFinite(parsed?.ai?.chips)
      || !Number.isFinite(parsed?.player?.chips) || !('game' in parsed)
      || (parsed.game !== null && !['blackjack', 'oldmaid', 'holdem', 'hanafuda', 'itemb'].includes(parsed.game))) {
      throw new Error('无法识别桌面存档结构');
    }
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
    // 旧版本缺少不同字段；逐项补齐，不让一个分支跳过另一个迁移。
    const state: TableState = {
      ...parsed,
      blackjack: parsed.blackjack ?? null,
      oldmaid: parsed.oldmaid ?? null,
      holdem: parsed.holdem ?? null,
      hanafuda: parsed.hanafuda ?? null,
      itemBlackjack: parsed.itemBlackjack ?? null,
      gameSeats: parsed.gameSeats ?? {},
      seatsOwner: parsed.seatsOwner ?? null,
    };
    const games = {
      blackjack: state.blackjack, oldmaid: state.oldmaid, holdem: state.holdem,
      hanafuda: state.hanafuda, itemb: state.itemBlackjack,
    };
    if (state.game !== null && !games[state.game]) throw new Error('活动游戏缺少对局数据');
    if (parsed.gameSeats === undefined) {
      for (const game of ['blackjack', 'holdem', 'hanafuda', 'itemb'] as const) {
        if (games[game]) state.gameSeats[game] = { ai: { ...parsed.ai }, player: { ...parsed.player } };
      }
      state.seatsOwner ??= state.game ?? (state.blackjack ? 'blackjack' : state.holdem ? 'holdem' : state.hanafuda ? 'hanafuda' : state.itemBlackjack ? 'itemb' : null);
    }
    return state;
  } catch (error) {
    throw new Error(`无法加载月下牌桌存档，原文件未修改：${file}`, { cause: error });
  }
}

/** 原子写入当前桌面状态。 */
export function saveTable(dataDir: string, state: TableState): void {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, 'casino-table.json');
  const tmp = `${file}.tmp`;
  const version = state.version + 1;
  writeFileSync(tmp, JSON.stringify({ ...state, version }, null, 2), 'utf8');
  renameSync(tmp, file);
  state.version = version;
}
