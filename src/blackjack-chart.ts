/**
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
export const BLACKJACK_CHART_S17: StrategyChart = {
  hard: {
    5: 'HHHHHHHHHH',
    6: 'HHHHHHHHHH',
    7: 'HHHHHHHHHH',
    8: 'HHHHDDHHHH',
    9: 'HDDDDDHHHH',
    10: 'HDDDDDDDDH',
    11: 'DDDDDDDDDD',
    12: 'HHHSSSHHHH',
    13: 'HSSSSSHHHH',
    14: 'HSSSSSHHHH',
    15: 'HSSSSSHHHH',
    16: 'RSSSSSHHHR',
    17: 'SSSSSSSSSS',
    18: 'SSSSSSSSSS',
    19: 'SSSSSSSSSS',
    20: 'SSSSSSSSSS',
  },
  soft: {
    13: 'HHHDDDHHHH',
    14: 'HHHDDDHHHH',
    15: 'HHHDDDHHHH',
    16: 'HHHDDDHHHH',
    17: 'HDDDDDHHHH',
    18: 'SSDDDDSSHH',
    19: 'SSSSSDSSSS',
    20: 'SSSSSSSSSS',
  },
  pairs: {
    2: 'HPPPPPPHHH',
    3: 'HPPPPPPPHH',
    4: 'HHHPPPHHHH',
    5: 'HDDDDDDDDH',
    6: 'HPPPPPPHHH',
    7: 'HPPPPPPPHr',
    8: 'PPPPPPPPPP',
    9: 'SPPPPPSPPS',
    10: 'SSSSSSSSSS',
    11: 'PPPPPPPPPP',
  },
};

/** 庄家软 17 也补牌(H17)。 */
export const BLACKJACK_CHART_H17: StrategyChart = {
  hard: {
    5: 'HHHHHHHHHH',
    6: 'HHHHHHHHHH',
    7: 'HHHHHHHHHH',
    8: 'HHHHDDHHHH',
    9: 'HDDDDDHHHH',
    10: 'HDDDDDDDDH',
    11: 'DDDDDDDDDD',
    12: 'HHHSSSHHHH',
    13: 'HSSSSSHHHH',
    14: 'HSSSSSHHHH',
    15: 'RSSSSSHHHH',
    16: 'RSSSSSHHHR',
    17: 'rSSSSSSSSS',
    18: 'SSSSSSSSSS',
    19: 'SSSSSSSSSS',
    20: 'SSSSSSSSSS',
  },
  soft: {
    13: 'HHHDDDHHHH',
    14: 'HHHDDDHHHH',
    15: 'HHHDDDHHHH',
    16: 'HHHDDDHHHH',
    17: 'HDDDDDHHHH',
    18: 'HSDDDDSSHH',
    19: 'SSSSSDSSSS',
    20: 'SSSSSSSSSS',
  },
  pairs: {
    2: 'HPPPPPPHHH',
    3: 'HPPPPPPPHH',
    4: 'HHHPPPHHHH',
    5: 'HDDDDDDDDH',
    6: 'HPPPPPPHHH',
    7: 'RPPPPPPPHr',
    8: 'PPPPPPPPPP',
    9: 'SPPPPPSPPS',
    10: 'SSSSSSSSSS',
    11: 'PPPPPPPPPP',
  },
};
