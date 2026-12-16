/**
 * AI 个人牌局档案:跨场保存 AI 自己的决策留痕(基本策略一致/偏离、胜率自估与实际、每局结果),
 * 供「近况」回执与后续周期复盘使用。只存引擎可验证的事实与 AI 当时看得到的信息,
 * 不存对手暗牌、藏牌、山札顺序等隐藏信息。文件 casino-self-review.json 存 dataDir,
 * 与场次归档同目录;损坏时当空表,旧档缺文件按空表处理。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BasicAction, HandKind } from './blackjack-coach.ts';

/** 一次胜率自估(0–1)与实际结果(赢 1 / 平 0.5 / 输 0)。 */
export interface ReviewEstimate {
  predicted: number;
  actual: number;
}

/** 21 点一手里的一次基本策略偏离(局面 + 所选 + 基准;与 StrategyStep 的子集一致)。 */
export interface ReviewDeviation {
  kind: HandKind;
  total: number;
  up: number;
  action: BasicAction;
  base: BasicAction;
  code: string;
}

export interface BlackjackReview {
  /** 对应桌面结算事务；旧记录没有此字段。 */
  settlementId?: string;
  at: string;
  /** 本手从 AI 视角的净筹码变化(含保险)。 */
  delta: number;
  /** 本手 AI 闲家的决策步数、与基本策略基准一致的步数。 */
  decisions: number;
  matched: number;
  deviations: ReviewDeviation[];
  /** 每手牌最后一步的自估与实际(0–1)。 */
  estimates: ReviewEstimate[];
}

export interface HoldemReview {
  /** 对应桌面结算事务；旧记录没有此字段。 */
  settlementId?: string;
  at: string;
  round: number;
  winner: 'ai' | 'player' | 'split';
  by: 'fold' | 'showdown';
  pot: number;
  /** 从 AI 视角的本手净变化。 */
  delta: number;
  estimate?: ReviewEstimate;
}

export interface OldMaidReview {
  /** 对应桌面结算事务；旧记录没有此字段。 */
  settlementId?: string;
  at: string;
  winner: 'ai' | 'player';
  estimate?: ReviewEstimate;
}

export interface HanafudaReview {
  /** 对应桌面结算事务；旧记录没有此字段。 */
  settlementId?: string;
  at: string;
  round: number;
  winner: 'ai' | 'player' | 'draw';
  /** 本局收手者文数(流局 0)。 */
  aiScore: number;
  playerScore: number;
  estimate?: ReviewEstimate;
}

export interface ItembReview {
  /** 对应桌面结算事务；旧记录没有此字段。 */
  settlementId?: string;
  at: string;
  round: number;
  winner: 'ai' | 'player' | 'carry';
  pot: number;
  estimate?: ReviewEstimate;
}

export interface SelfReviewArchive {
  version: 1;
  blackjack: BlackjackReview[];
  holdem: HoldemReview[];
  oldmaid: OldMaidReview[];
  hanafuda: HanafudaReview[];
  itemb: ItembReview[];
}

export type SelfReviewEntry =
  | { game: 'blackjack'; record: BlackjackReview }
  | { game: 'holdem'; record: HoldemReview }
  | { game: 'oldmaid'; record: OldMaidReview }
  | { game: 'hanafuda'; record: HanafudaReview }
  | { game: 'itemb'; record: ItembReview };

/** 各玩法滚动保留的最近记录数(新的在前)。 */
export const SELF_REVIEW_LIMITS = { blackjack: 100, holdem: 100, oldmaid: 60, hanafuda: 100, itemb: 100 } as const;

const REVIEW_FILE = 'casino-self-review.json';

export function emptySelfReview(): SelfReviewArchive {
  return { version: 1, blackjack: [], holdem: [], oldmaid: [], hanafuda: [], itemb: [] };
}

/** 读档案;文件不存在或损坏返回空表,各列表按上限截断。 */
export function loadSelfReview(dataDir: string): SelfReviewArchive {
  const file = join(dataDir, REVIEW_FILE);
  if (!existsSync(file)) return emptySelfReview();
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<SelfReviewArchive>;
    return {
      version: 1,
      blackjack: Array.isArray(parsed?.blackjack) ? parsed.blackjack.slice(0, SELF_REVIEW_LIMITS.blackjack) : [],
      holdem: Array.isArray(parsed?.holdem) ? parsed.holdem.slice(0, SELF_REVIEW_LIMITS.holdem) : [],
      oldmaid: Array.isArray(parsed?.oldmaid) ? parsed.oldmaid.slice(0, SELF_REVIEW_LIMITS.oldmaid) : [],
      hanafuda: Array.isArray(parsed?.hanafuda) ? parsed.hanafuda.slice(0, SELF_REVIEW_LIMITS.hanafuda) : [],
      itemb: Array.isArray(parsed?.itemb) ? parsed.itemb.slice(0, SELF_REVIEW_LIMITS.itemb) : [],
    };
  } catch {
    return emptySelfReview();
  }
}

export function saveSelfReview(dataDir: string, archive: SelfReviewArchive): void {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, REVIEW_FILE);
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(archive, null, 2), 'utf8');
  renameSync(tmp, file);
}

function pushCapped<T>(list: T[], record: T, limit: number): void {
  list.unshift(record);
  if (list.length > limit) list.length = limit;
}

export function addBlackjackReview(archive: SelfReviewArchive, record: BlackjackReview): void {
  pushCapped(archive.blackjack, record, SELF_REVIEW_LIMITS.blackjack);
}

export function addHoldemReview(archive: SelfReviewArchive, record: HoldemReview): void {
  pushCapped(archive.holdem, record, SELF_REVIEW_LIMITS.holdem);
}

export function addOldMaidReview(archive: SelfReviewArchive, record: OldMaidReview): void {
  pushCapped(archive.oldmaid, record, SELF_REVIEW_LIMITS.oldmaid);
}

export function addHanafudaReview(archive: SelfReviewArchive, record: HanafudaReview): void {
  pushCapped(archive.hanafuda, record, SELF_REVIEW_LIMITS.hanafuda);
}

export function addItembReview(archive: SelfReviewArchive, record: ItembReview): void {
  pushCapped(archive.itemb, record, SELF_REVIEW_LIMITS.itemb);
}

/** 将待恢复的复盘记录按结算 ID 幂等写入；无复盘内容的结算只需清理事务。 */
export function appendSelfReviewOnce(archive: SelfReviewArchive, entry: SelfReviewEntry): boolean {
  const { record } = entry;
  if ('settlementId' in record && record.settlementId
    && archive[entry.game].some((saved) => saved?.settlementId === record.settlementId)) return false;
  switch (entry.game) {
    case 'blackjack': addBlackjackReview(archive, entry.record); break;
    case 'holdem': addHoldemReview(archive, entry.record); break;
    case 'oldmaid': addOldMaidReview(archive, entry.record); break;
    case 'hanafuda': addHanafudaReview(archive, entry.record); break;
    case 'itemb': addItembReview(archive, entry.record); break;
  }
  return true;
}

/** 自估校准摘要:百分比四舍五入到整数(0–100)。 */
export interface EstimateSummary {
  samples: number;
  predictedPct: number;
  actualPct: number;
}

function summarizeEstimates(estimates: readonly ReviewEstimate[]): EstimateSummary | undefined {
  let samples = 0;
  let predictedSum = 0;
  let actualSum = 0;
  for (const item of estimates) {
    if (!item || !Number.isFinite(item.predicted) || !Number.isFinite(item.actual)) continue;
    samples++;
    predictedSum += item.predicted;
    actualSum += item.actual;
  }
  if (!samples) return undefined;
  return {
    samples,
    predictedPct: Math.round((predictedSum / samples) * 100),
    actualPct: Math.round((actualSum / samples) * 100),
  };
}

/** 21 点近况:最近 window 手(新的在前)的基本策略一致率、最常见偏离与自估校准;无记录返回 null。 */
export interface BlackjackReviewSummary {
  hands: number;
  decisions: number;
  matched: number;
  topDeviation?: ReviewDeviation & { count: number };
  estimate?: EstimateSummary;
}

export function summarizeBlackjackReview(records: readonly BlackjackReview[], window: number = SELF_REVIEW_LIMITS.blackjack): BlackjackReviewSummary | null {
  const recent = records.slice(0, window);
  if (!recent.length) return null;
  let decisions = 0;
  let matched = 0;
  const estimates: ReviewEstimate[] = [];
  const counts = new Map<string, ReviewDeviation & { count: number }>();
  for (const record of recent) {
    decisions += record.decisions ?? 0;
    matched += record.matched ?? 0;
    for (const deviation of record.deviations ?? []) {
      const key = `${deviation.kind}|${deviation.total}|${deviation.up}|${deviation.action}|${deviation.base}|${deviation.code}`;
      const existing = counts.get(key);
      if (existing) existing.count++;
      else counts.set(key, { ...deviation, count: 1 });
    }
    for (const estimate of record.estimates ?? []) estimates.push(estimate);
  }
  let topDeviation: (ReviewDeviation & { count: number }) | undefined;
  for (const entry of counts.values()) {
    if (!topDeviation || entry.count > topDeviation.count) topDeviation = entry;
  }
  const estimate = summarizeEstimates(estimates);
  return {
    hands: recent.length,
    decisions,
    matched,
    ...(topDeviation ? { topDeviation } : {}),
    ...(estimate ? { estimate } : {}),
  };
}

export interface HoldemReviewSummary {
  hands: number;
  wins: number;
  splits: number;
  losses: number;
  net: number;
  estimate?: EstimateSummary;
}

export function summarizeHoldemReview(records: readonly HoldemReview[], window: number = SELF_REVIEW_LIMITS.holdem): HoldemReviewSummary | null {
  const recent = records.slice(0, window);
  if (!recent.length) return null;
  let wins = 0;
  let splits = 0;
  let losses = 0;
  let net = 0;
  const estimates: ReviewEstimate[] = [];
  for (const record of recent) {
    if (record.winner === 'ai') wins++;
    else if (record.winner === 'split') splits++;
    else losses++;
    net += record.delta ?? 0;
    if (record.estimate) estimates.push(record.estimate);
  }
  const estimate = summarizeEstimates(estimates);
  return { hands: recent.length, wins, splits, losses, net, ...(estimate ? { estimate } : {}) };
}

export interface OldMaidReviewSummary {
  games: number;
  wins: number;
  losses: number;
  estimate?: EstimateSummary;
}

export function summarizeOldMaidReview(records: readonly OldMaidReview[], window: number = SELF_REVIEW_LIMITS.oldmaid): OldMaidReviewSummary | null {
  const recent = records.slice(0, window);
  if (!recent.length) return null;
  const wins = recent.filter((record) => record.winner === 'ai').length;
  const estimates = recent.flatMap((record) => (record.estimate ? [record.estimate] : []));
  const estimate = summarizeEstimates(estimates);
  return { games: recent.length, wins, losses: recent.length - wins, ...(estimate ? { estimate } : {}) };
}

export interface HanafudaReviewSummary {
  rounds: number;
  wins: number;
  draws: number;
  losses: number;
  estimate?: EstimateSummary;
}

export function summarizeHanafudaReview(records: readonly HanafudaReview[], window: number = SELF_REVIEW_LIMITS.hanafuda): HanafudaReviewSummary | null {
  const recent = records.slice(0, window);
  if (!recent.length) return null;
  let wins = 0;
  let draws = 0;
  let losses = 0;
  const estimates: ReviewEstimate[] = [];
  for (const record of recent) {
    if (record.winner === 'ai') wins++;
    else if (record.winner === 'draw') draws++;
    else losses++;
    if (record.estimate) estimates.push(record.estimate);
  }
  const estimate = summarizeEstimates(estimates);
  return { rounds: recent.length, wins, draws, losses, ...(estimate ? { estimate } : {}) };
}

export interface ItembReviewSummary {
  rounds: number;
  wins: number;
  carries: number;
  losses: number;
  estimate?: EstimateSummary;
}

export function summarizeItembReview(records: readonly ItembReview[], window: number = SELF_REVIEW_LIMITS.itemb): ItembReviewSummary | null {
  const recent = records.slice(0, window);
  if (!recent.length) return null;
  let wins = 0;
  let carries = 0;
  let losses = 0;
  const estimates: ReviewEstimate[] = [];
  for (const record of recent) {
    if (record.winner === 'ai') wins++;
    else if (record.winner === 'carry') carries++;
    else losses++;
    if (record.estimate) estimates.push(record.estimate);
  }
  const estimate = summarizeEstimates(estimates);
  return { rounds: recent.length, wins, carries, losses, ...(estimate ? { estimate } : {}) };
}
