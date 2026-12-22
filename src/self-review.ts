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
  /** Archive format is normalized to v2 on load; v1 files migrate in memory without losing valid rows. */
  version: 2;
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
const GAMES = ['blackjack', 'holdem', 'oldmaid', 'hanafuda', 'itemb'] as const;
const ACTIONS = ['hit', 'stand', 'double', 'split', 'surrender'] as const;
const HAND_KINDS = ['hard', 'soft', 'pair'] as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function integer(value: unknown): value is number {
  return finite(value) && Number.isSafeInteger(value);
}

function nonNegativeInteger(value: unknown): value is number {
  return integer(value) && value >= 0;
}

function optionalSettlementId(value: Record<string, unknown>): boolean {
  return value.settlementId === undefined || (typeof value.settlementId === 'string' && value.settlementId.length > 0);
}

function validEstimate(value: unknown): value is ReviewEstimate {
  return isObject(value) && finite(value.predicted) && value.predicted >= 0 && value.predicted <= 1
    && finite(value.actual) && [0, 0.5, 1].includes(value.actual);
}

function validDeviation(value: unknown): value is ReviewDeviation {
  return isObject(value)
    && HAND_KINDS.includes(value.kind as HandKind)
    && nonNegativeInteger(value.total) && nonNegativeInteger(value.up)
    && ACTIONS.includes(value.action as BasicAction) && ACTIONS.includes(value.base as BasicAction)
    && typeof value.code === 'string' && value.code.length > 0;
}

function validBlackjack(value: unknown): value is BlackjackReview {
  return isObject(value) && optionalSettlementId(value) && typeof value.at === 'string'
    && finite(value.delta) && nonNegativeInteger(value.decisions) && nonNegativeInteger(value.matched)
    && value.matched <= value.decisions && Array.isArray(value.deviations) && value.deviations.every(validDeviation)
    && Array.isArray(value.estimates) && value.estimates.every(validEstimate);
}

function validHoldem(value: unknown): value is HoldemReview {
  return isObject(value) && optionalSettlementId(value) && typeof value.at === 'string'
    && nonNegativeInteger(value.round) && ['ai', 'player', 'split'].includes(String(value.winner))
    && ['fold', 'showdown'].includes(String(value.by)) && finite(value.pot) && value.pot >= 0 && finite(value.delta)
    && (value.estimate === undefined || validEstimate(value.estimate));
}

function validOldMaid(value: unknown): value is OldMaidReview {
  return isObject(value) && optionalSettlementId(value) && typeof value.at === 'string'
    && ['ai', 'player'].includes(String(value.winner))
    && (value.estimate === undefined || validEstimate(value.estimate));
}

function validHanafuda(value: unknown): value is HanafudaReview {
  return isObject(value) && optionalSettlementId(value) && typeof value.at === 'string'
    && nonNegativeInteger(value.round) && ['ai', 'player', 'draw'].includes(String(value.winner))
    && nonNegativeInteger(value.aiScore) && nonNegativeInteger(value.playerScore)
    && (value.estimate === undefined || validEstimate(value.estimate));
}

function validItemb(value: unknown): value is ItembReview {
  return isObject(value) && optionalSettlementId(value) && typeof value.at === 'string'
    && nonNegativeInteger(value.round) && ['ai', 'player', 'carry'].includes(String(value.winner))
    && finite(value.pot) && value.pot >= 0 && (value.estimate === undefined || validEstimate(value.estimate));
}

function validatedList<T>(value: unknown, valid: (record: unknown) => record is T, limit: number): T[] {
  if (!Array.isArray(value)) return [];
  const records: T[] = [];
  // Filter before cap: a corrupt recent row must not evict an older valid row.
  for (const record of value) {
    if (valid(record)) records.push(record);
    if (records.length >= limit) break;
  }
  return records;
}

export function emptySelfReview(): SelfReviewArchive {
  return { version: 2, blackjack: [], holdem: [], oldmaid: [], hanafuda: [], itemb: [] };
}

/** Read v1/v2 archives; migrate valid legacy records in memory and isolate malformed rows. */
export function loadSelfReview(dataDir: string): SelfReviewArchive {
  const file = join(dataDir, REVIEW_FILE);
  if (!existsSync(file)) return emptySelfReview();
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!isObject(parsed) || ![1, 2].includes(Number(parsed.version))) return emptySelfReview();
    return {
      version: 2,
      blackjack: validatedList(parsed.blackjack, validBlackjack, SELF_REVIEW_LIMITS.blackjack),
      holdem: validatedList(parsed.holdem, validHoldem, SELF_REVIEW_LIMITS.holdem),
      oldmaid: validatedList(parsed.oldmaid, validOldMaid, SELF_REVIEW_LIMITS.oldmaid),
      hanafuda: validatedList(parsed.hanafuda, validHanafuda, SELF_REVIEW_LIMITS.hanafuda),
      itemb: validatedList(parsed.itemb, validItemb, SELF_REVIEW_LIMITS.itemb),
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

export interface CalibrationBucket {
  range: '0-24' | '25-49' | '50-74' | '75-100';
  samples: number;
  predictedPct: number;
  actualPct: number;
}

/** Error scores are probability differences: MAE is in percentage points, MSE in squared points. */
export interface EstimateSummary {
  samples: number;
  predictedPct: number;
  actualPct: number;
  maePct: number;
  msePctSquared: number;
  reliable: boolean;
  buckets: CalibrationBucket[];
}

const BUCKET_RANGES: CalibrationBucket['range'][] = ['0-24', '25-49', '50-74', '75-100'];
const MIN_RELIABLE_ESTIMATE_SAMPLES = 10;

function summarizeEstimates(estimates: readonly ReviewEstimate[]): EstimateSummary | undefined {
  const buckets = BUCKET_RANGES.map((range) => ({ range, samples: 0, predictedSum: 0, actualSum: 0 }));
  let samples = 0;
  let predictedSum = 0;
  let actualSum = 0;
  let absoluteErrorSum = 0;
  let squaredErrorSum = 0;
  for (const item of estimates) {
    if (!validEstimate(item)) continue;
    samples++;
    predictedSum += item.predicted;
    actualSum += item.actual;
    const error = item.predicted - item.actual;
    absoluteErrorSum += Math.abs(error);
    squaredErrorSum += error * error;
    const bucket = buckets[Math.min(3, Math.floor(item.predicted * 4))]!;
    bucket.samples++;
    bucket.predictedSum += item.predicted;
    bucket.actualSum += item.actual;
  }
  if (!samples) return undefined;
  const pct = (value: number): number => Math.round(value * 100);
  return {
    samples,
    predictedPct: pct(predictedSum / samples),
    actualPct: pct(actualSum / samples),
    maePct: pct(absoluteErrorSum / samples),
    msePctSquared: Math.round((squaredErrorSum / samples) * 10000),
    reliable: samples >= MIN_RELIABLE_ESTIMATE_SAMPLES,
    buckets: buckets.filter((bucket) => bucket.samples > 0).map((bucket) => ({
      range: bucket.range,
      samples: bucket.samples,
      predictedPct: pct(bucket.predictedSum / bucket.samples),
      actualPct: pct(bucket.actualSum / bucket.samples),
    })),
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
