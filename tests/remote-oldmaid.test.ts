/** 联机抽鬼牌引擎:跨局状态不得残留(弃牌堆每局从零开始)。 */
import { describe, it, expect } from 'vitest';
import { RemoteOldMaid } from '../src/remote-oldmaid.ts';

describe('联机抽鬼牌:跨局状态', () => {
  it('第二局弃牌堆从零开始,不叠加上一局的弃牌对', () => {
    const e = new RemoteOldMaid({
      stake: 10,
      bankChips: 100,
      playerChips: 100,
      rng: () => 0, // 抽对手第一张
      deck: [
        { rank: 3, suit: 0 }, { rank: 5, suit: 2 }, { rank: 9, suit: 3 }, { rank: 7, suit: 1 },
      ],
    });
    e.startHand();
    // 摆残局:玩家手里单张 7,庄家第一张也是 7 → 玩家抽走即成对弃掉并空手。
    e.state!.playerHand = [{ rank: 7, suit: 0 }];
    e.state!.bankHand = [{ rank: 7, suit: 1 }, { rank: 5, suit: 2 }, { rank: 9, suit: 3 }];
    e.state!.turn = 'player';
    e.playerDraws();
    expect(e.state!.done).toBe(true);
    expect(e.lastSettle!.winner).toBe('player');
    expect(e.state!.discards.length).toBe(1); // 本局弃掉一对

    e.startHand();
    expect(e.state!.done).toBe(false);
    expect(e.state!.discards.length).toBe(0); // 修复前会带着上一局的 1 对
  });
});
