/**
 * 按本桌规则算出 21 点基本策略(庄家软 17 停 / 补牌各一张),写入 src/blackjack-chart.ts。
 * 改了 blackjack-strategy.ts 的算法,或桌规(加倍、分牌、投降、软 17)之后重跑:
 *   npx tsx scripts/gen-blackjack-chart.mjs          重算并写入
 *   npx tsx scripts/gen-blackjack-chart.mjs --check  只比对不写入;与现有文件不一致时退出码 1
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeStrategyChart } from '../src/blackjack-strategy.ts';

const target = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'blackjack-chart.ts');

const rows = (table) =>
  Object.keys(table)
    .map(Number)
    .sort((a, b) => a - b)
    .map((key) => `    ${key}: '${table[key]}',`)
    .join('\n');
const literal = (chart) => `{
  hard: {
${rows(chart.hard)}
  },
  soft: {
${rows(chart.soft)}
  },
  pairs: {
${rows(chart.pairs)}
  },
}`;

const s17 = computeStrategyChart({ hitsSoft17: false });
const h17 = computeStrategyChart({ hitsSoft17: true });
const text = `/**
 * 21 点基本策略表(总点数口径):由 scripts/gen-blackjack-chart.mjs 按 blackjack-strategy.ts 的算法
 * 和本桌规则算出后写入,不要手改——改了规则或算法就重跑脚本。
 * 每行 10 格,对应庄家明牌 A 2 3 4 5 6 7 8 9 10;字母含义见 model-text 的 rulesBlackjackChartLegend。
 * 运行时只读这两张表,不加载求解器。
 */

/** 基本策略表:hard 硬牌点数 5–20(A 只记 1),soft 软牌点数 13–20(A 记 11),pairs 对子(11 = A,A)。 */
export interface StrategyChart {
  hard: Record<number, string>;
  soft: Record<number, string>;
  pairs: Record<number, string>;
}

/** 庄家软 17 停牌(S17)。 */
export const BLACKJACK_CHART_S17: StrategyChart = ${literal(s17)};

/** 庄家软 17 也补牌(H17)。 */
export const BLACKJACK_CHART_H17: StrategyChart = ${literal(h17)};
`;

if (process.argv.includes('--check')) {
  const current = readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
  if (current !== text) {
    console.error('src/blackjack-chart.ts 与按当前算法重算的结果不一致,重跑 scripts/gen-blackjack-chart.mjs 更新。');
    process.exit(1);
  }
  console.log('src/blackjack-chart.ts 与重算结果一致。');
} else {
  writeFileSync(target, text);
  console.log('已写入 src/blackjack-chart.ts');
}
