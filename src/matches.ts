/**
 * 场次记录:主人点「记录并重来」时归档一场(双方筹码与战绩),最多存最近 10 场。
 * 文件名以 World id 开头(casino-matches.json),存 ctx.dataDir,损坏时当空表。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** 一场归档时的 AI 自我记录摘要(1.2.24 起;旧档无此字段)。 */
export interface MatchReview {
  /** 21 点基本策略一致情况(本场累计)。 */
  strategy?: { decisions: number; matched: number };
  /** 胜率自估累计(0–1 概率之和,本场累计)。 */
  estimate?: { samples: number; predictedSum: number; actualSum: number };
}

export interface MatchRecord {
  at: string;
  /** 这一场打过的手数。 */
  rounds: number;
  aiChips: number;
  playerChips: number;
  aiNet: number;
  playerNet: number;
  winner: 'ai' | 'player' | 'tie';
  /** 本场结束时的 AI 自我记录摘要;旧档或本场没有任何自估/决策时缺省。 */
  review?: MatchReview;
}

const MAX_MATCHES = 10;

export function loadMatches(dataDir: string): MatchRecord[] {
  const file = join(dataDir, 'casino-matches.json');
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { matches?: MatchRecord[] };
    if (!Array.isArray(parsed?.matches)) return [];
    return parsed.matches.slice(0, MAX_MATCHES);
  } catch {
    return [];
  }
}

export function saveMatches(dataDir: string, matches: readonly MatchRecord[]): void {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, 'casino-matches.json');
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify({ matches: matches.slice(0, MAX_MATCHES) }, null, 2), 'utf8');
  renameSync(tmp, file);
}

export const MATCHES_LIMIT = MAX_MATCHES;
