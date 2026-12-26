/**
 * What the bot reads from this World (events, tool receipts, error texts), in Chinese and in
 * English; `en: typeof zh` keeps the two tables' keys and signatures the same. The deployment's
 * `language` config picks the table (see modelLanguage()); anything but `en` reads Chinese.
 * What the person typed or clicked on the panel goes into these lines as it came.
 *
 * 称呼:对面玩家的称呼不是写死的——表里用 {{owner}} / {{Owner}} 占位,由
 * worlds.casino.ownerLabel 配置替换(留空 = zh「用户」/ en "the user");主仆等关系
 * 在设置里自定义(如「主人」),模型与面板保持一致。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type ModelLanguage = 'zh' | 'en';

const zh = {
  statusGameBlackjack: '【21 点】',
  statusGameOldMaid: '【抽鬼牌】',
  statusGameHoldem: '【德州扑克】',
  statusGameHanafuda: '【花札 こいこい】',
  hanafudaNewRound: (round: number, rounds: number) => `花札第 ${round} 局开始(共 ${rounds} 局),8 张手牌、8 张场牌;配对只看月份,成役后收手或喊こいこい。`,
  hanafudaTurnNotify: '轮到你在花札里打牌了:用 casino_table 看你的手牌与场牌,再用 hanafuda_act 的 play(带 index)打一张——有同月的场牌会自动收走,随后引擎替你翻山札;成役后你会收到こいこい/收手的决策通知。',
  hanafudaDecideNotify: '你成役了:用 hanafuda_act 的 koikoi 继续搏更高役(被反超对方翻倍),或 stop 收手落袋。',
  hanafudaStatusHead: (round: number, rounds: number) => `第 ${round}/${rounds} 局`,
  hanafudaStatusScore: (ai: number, owner: number, matchAi: number, matchOwner: number) => `役分:你 ${ai} — {{owner}} ${owner};累计文:你 ${matchAi} — {{owner}} ${matchOwner}。`,
  hanafudaStatusCounts: (al: number, at: number, an: number, ak: number, pl: number, pt: number, pn: number, pk: number) =>
    `收集:你 光${al}/种${at}/短${an}/粕${ak} — {{owner}} 光${pl}/种${pt}/短${pn}/粕${pk}。`,
  hanafudaStatusHands: (aiHand: string[], ownerCount: number, field: string[], deckCount: number) => `你的手(${aiHand.length} 张):${aiHand.join(' ') || '—'};{{owner}}手 ${ownerCount} 张(暗);场牌 ${field.length} 张:${field.join(' ') || '—'};山札 ${deckCount} 张。`,
  hanafudaStatusYaku: (yaku: string) => `当前役:${yaku}。`,
  hanafudaStatusChips: (ai: number, owner: number) => `筹码(本游戏):你 ${ai} — {{owner}} ${owner}。`,
  hanafudaStatusTurnYou: '轮到你打牌(用 hanafuda_act play)。',
  hanafudaStatusTurnOwner: '轮到{{owner}}打牌。',
  hanafudaStatusDecideYou: '你成役了:hanafuda_act 选 koikoi(继续)或 stop(收手)。',
  hanafudaStatusDecideOwner: '{{owner}}成役,正在决定收手还是继续。',
  hanafudaMatchDone: (matchAi: number, matchOwner: number) => `整场打完:你 ${matchAi} 文 — {{owner}} ${matchOwner} 文。`,
  hanafudaBadIndex: (count: number) => `index 要在 0 到 ${count - 1} 之间(手牌现有 ${count} 张)。`,
  hanafudaPickPrompt: (cardA: string, cardB: string) => `场上有两张同月牌：index 0 = ${cardA}；index 1 = ${cardB}。用 hanafuda_act 的 pick 选收一张，另一张留场。`,
  hanafudaNothingToPick: '现在没有场牌选择要做。',
  hanafudaNothingToDecide: '现在没有成役决策要做。',
  hanafudaNotYourPhase: '现在不是打牌阶段(先处理选择或决策)。',
  hanafudaNotYourTurn: '还没轮到你。',
  hanafudaUnknownAct: 'hanafuda_act 的动作要写 play / pick / koikoi / stop。',
  hanafudaYakuFormed: (yaku: string, score: number) => `成役:${yaku}(当前 ${score} 文)。koikoi 继续搏更高,或收手落袋?`,
  hanafudaNoYakuPass: '没有成役,继续下一回合。',
  hanafudaRevealed: (round: number, card: string) => `第 ${round} 局山札翻出：${card}。`,
  hanafudaCollectDetail: (self: string[], owner: string[]) => `你的收集：光 ${self[0]}；种 ${self[1]}；短 ${self[2]}；粕 ${self[3]}。\n{{owner}}的收集：光 ${owner[0]}；种 ${owner[1]}；短 ${owner[2]}；粕 ${owner[3]}。`,
  hanafudaNotation: '牌面记号：♠ 光、♥ 种、♦ 短册、♣ 粕。月份：A 松、2 梅、3 樱、4 藤、5 菖蒲、6 牡丹、7 萩、8 芒、9 菊、10 红叶、J 柳、Q 桐。同点数就是同月；9♥（菊上杯）是种牌，也计入粕役。',
  hanafudaKoikoiCalled: 'こいこい!继续打——被对方反超收手的话,对方翻倍。',
  hanafudaKoikoiNoHand: '你的手牌已打完,没法继续——こいこい只会把这一局拖成流局(成役的分白丢),已按收手结算。',
  hanafudaMatchOver: '整场花札已结束,面板可再来一场。',
  hanafudaRoundResult: (round: number, winner: string, score: number, matchAi: number, matchOwner: number, aiChips: number, ownerChips: number) =>
    `花札第 ${round} 局:${winner},${score} 文。累计文:你 ${matchAi} — {{owner}} ${matchOwner}。筹码:你 ${aiChips} — {{owner}} ${ownerChips}。`,
  hanafudaDrawResult: (round: number, matchOver: number) =>
    matchOver ? `花札第 ${round} 局流局,整场就此打完。` : `花札第 ${round} 局流局(双方都没收手),下一局重新发牌。`,
  hanafudaHistoryTitle: (n: number) => `最近 ${n} 局花札:`,
  hanafudaHistoryLine: (i: number, round: number, winner: string, aiScore: number, ownerScore: number) =>
    `${i}. 第 ${round} 局:${winner}(你 ${aiScore} — {{owner}} ${ownerScore} 文)。`,
  oldMaidTurnYou: (ownerCount: number) => `轮到你抽牌:从{{owner}}手中抽一张(对方现有 ${ownerCount} 张)。`,
  oldMaidTurnOwner: (aiCount: number) => `轮到{{owner}}抽牌(你现有 ${aiCount} 张)。`,
  oldMaidTurnNotify: (ownerCount: number) => `轮到你在抽鬼牌里抽牌了:从{{owner}}手中(现有 ${ownerCount} 张,背面朝上)随机抽一张。用 oldmaid_draw。`,
  oldMaidYourHand: (summary: string, count: number) => `你的手(${count} 张):${summary}`,
  oldMaidOwnerHand: (count: number) => `{{owner}}的手:${count} 张(背面朝上)。`,
  oldMaidDiscards: (n: number, summary: string) => `已弃对子:${n} 对${summary ? `(按点数:${summary})` : ''}。`,
  oldMaidScore: (ai: number, owner: number) => `抽鬼牌胜场:你 ${ai} — {{owner}} ${owner}。`,
  oldMaidDrawReceipt: (card: string, ownSummary: string, ownCount: number, ownerCount: number, newPairs: number) =>
    `你抽到了 ${card}。你现有 ${ownCount} 张(${ownSummary});{{owner}}剩 ${ownerCount} 张。${newPairs > 0 ? `刚凑成 ${newPairs} 对,已弃掉。` : '未成对。'}`,
  oldMaidEndLine: (winner: string, aiCount: number, ownerCount: number, aiScore: number, ownerScore: number, hidden: string, ghost: string) =>
    `抽鬼牌一局结束:${winner}。开局藏起来的牌是 ${hidden}——它同点的落单牌就是鬼牌${ghost ? `,输家手里最后剩的正是 ${ghost}` : ''}。终局牌数——你 ${aiCount} 张,{{owner}} ${ownerCount} 张。胜场:你 ${aiScore} — {{owner}} ${ownerScore}。`,
  oldMaidBadIndex: (count: number) => `index 要在 0 到 ${count - 1} 之间(对方现有 ${count} 张)。`,
  returnedToLobby: '已返回大厅,这一手作废(筹码未动)。',
  oldMaidOver: (winner: string) => `抽鬼牌已结束(${winner})。`,
  oldMaidOverAlready: '这一局已经结束了。',
  oldMaidNotYourTurn: '还没轮到你抽牌。',
  errNewgameKind: '游戏要写 blackjack、oldmaid、holdem 或 hanafuda。',
  errWrongGame: '牌桌上现在进行的不是这个游戏。',
  oldMaidHistoryTitle: (n: number) => `最近 ${n} 场抽鬼牌:`,
  oldMaidHistoryLine: (i: number, winner: string) => `${i}. ${winner}。`,
  dealerRole: '庄家',
  playerRole: '闲家',
  // ── 通用 ──
  handInProgress: '手还在进行。',
  ownersHandInProgress: '{{owner}}的手还在进行。',
  noHandDeal: '现在没有进行中的手,先 deal。',
  handSettledDeal: '这一手已经结算了,先 deal 开新手。',
  notYourTurnAsDealer: '这一桌你是庄家(机械银行,引擎按规则替你打),没有闲家动作可做;{{owner}}的牌就是你的牌。',
  noGameYet: '还没开局,{{owner}}在面板选庄后才有你的角色。',
  youAreDealerNote: '这一桌你是庄家(机械银行,引擎按规则替你打),没有闲家动作可做。',
  dealerTurnInProgress: '庄家正在按规则打牌,稍等结算。',
  decideInsuranceFirst: '先决定保险(或声明不买),再打牌。',
  betFirst: '先下注,才有手可打。',
  unknownAction: (action: string, actions: string) => `未知动作 ${action};取 ${actions}。`,
  // ── 下注 ──
  betNotInteger: (raw: string) => `下注要是整数,收到 ${raw}。`,
  minBetIs: (n: number) => `最小下注 ${n}。`,
  maxBetIs: (n: number) => `单手上限 ${n}。`,
  cannotAffordBet: (chips: number, bet: number) => `余额 ${chips},押不起 ${bet}。`,
  betPlaced: (amount: number) => `{{owner}}下注 ${amount},让你坐庄。`,
  handAlreadyOpen: '这一手已经开了,别重复下注。',
  doubledOverMax: (n: number) => `加倍后会超过单手上限 ${n}。`,
  doubledOverBalance: (total: number, chips: number) => `加倍后你的总注 ${total} 超出了你的余额 ${chips}。`,
  doubleTwoCardsOnly: '只有一手的前两张牌能加倍。',
  splitOnceOnly: '这只允许分一次(两手)。',
  splitTwoCardsOnly: '只有刚发的两张牌能分。',
  splitSameRank: '两张牌点数相同才能分。',
  splitOverLimits: (total: number, chips: number) => `分牌后总注 ${total} 超出上限或你的余额 ${chips}。`,
  splitAcesNote: ',分 A 各一张即停',
  surrenderFreshOnly: '投降只在开局的前两张、还没分过牌的时候可以。',
  // ── 保险 ──
  notInsuranceTime: '现在不是决定保险的时候(只有庄家亮 A 才有)。',
  insuranceNotInteger: '保险金额要是非负整数,0 表示不买。',
  insuranceMaxIs: (n: number) => `保险最多 ${n}(底注的一半)。`,
  cannotAffordInsurance: (chips: number, amount: number) => `余额 ${chips} 付不起 ${amount} 的保险。`,
  insuranceBought: (amount: number) => `{{owner}}买保险 ${amount}。`,
  insuranceDeclined: '{{owner}}看了眼庄家的明牌 A,决定不买保险。',
  insuranceDecideFirst: '先决定保险(或声明不买),再打牌。',
  insurancePrompt: (max: number) => `庄家亮 A:先用 casino_player 的 insurance 决定保险(amount:0 为不买,最多 ${max})。`,
  insuranceTurn: (max: number, balance: number, bank: number) =>
    `庄家明牌是 A,你可以买保险:最多 ${max}(底注的一半),庄家是黑杰克就按 2:1 赔,不是就被收走;不想买就 amount:0。你的余额 ${balance},{{owner}}的银行 ${bank}。用 casino_player 的 insurance 决定。`,
  // ── 动作通知(AI 坐庄时{{owner}}的动作) ──
  ownerBets: (amount: number) => `{{owner}}下注 ${amount},让你坐庄。`,
  ownerHits: (card: string, cards: string, total: number, bust: string) => `{{owner}}要牌,拿到 ${card}:闲家手 ${cards}(${total} 点${bust})。`,
  ownerStands: (total: number, cards: string) => `{{owner}}停在 ${total} 点(${cards})。`,
  ownerDoubles: (bet: number, card: string, total: number, bust: string) => `{{owner}}加倍:注翻到 ${bet},补一张 ${card},停在 ${total} 点${bust}。`,
  ownerSplits: (bet: number, hand0: string, hand1: string, aces: string) => `{{owner}}把一对同点牌分成两手,各押 ${bet}:一手 ${hand0},二手 ${hand1}${aces}。`,
  ownerInsured: (amount: number) => `{{owner}}买保险 ${amount}。`,
  ownerDeclined: '{{owner}}看了眼庄家的明牌 A,决定不买保险。',
  ownerSurrendered: '{{owner}}投降,弃一半注结束这手。',
  bustNote: ',爆',
  // ── 结算 ──
  settleLine: (round: number, dealer: string, hands: string, dealerCards: string, dealerTotal: number, dealerBust: string, delta: string, aiChips: number, ownerChips: number) =>
    `第 ${round} 手结算(庄:${dealer})。 闲家 ${hands} 对 庄家 ${dealerCards}(${dealerTotal}${dealerBust})。 净 ${delta}。 你的筹码 ${aiChips},{{owner}} ${ownerChips}。`,
  outcomeWin: '赢',
  outcomeLose: '输',
  outcomePush: '平',
  outcomeBlackjack: '黑杰克',
  outcomeBust: '爆牌',
  outcomeSurrender: '投降',
  dealerBustNote: ',爆',
  // ── 场次 ──
  matchArchived: (rounds: number, aiChips: number, ownerChips: number, winner: string, startChips: number) =>
    `{{owner}}把这一场(${rounds} 手)归档了:结束时你 ${aiChips} / {{owner}} ${ownerChips} 筹码,${winner}。双方重新拿 ${startChips},新的一场等选庄开始。`,
  matchYouWin: '你赢',
  matchOwnerWins: '{{owner}}赢',
  matchTie: '打平',
  // ── 救济 ──
  reliefOnlyWhenBroke: (chips: number, minBet: number) => `救济只给破产的人:你的余额 ${chips} 还够最小注 ${minBet}。`,
  reliefGranted: (startChips: number, chips: number, count: number) => `救济金 ${startChips} 已到账,余额 ${chips};这是你第 ${count} 次破产。牌桌不记账外的东西。`,
  bankStatus: (chips: number, wins: number, losses: number, pushes: number, net: string, bankruptcies: number, ownerChips: number, ownerWins: number, ownerLosses: number, ownerPushes: number) =>
    `你的余额:${chips}(累计 ${wins} 胜 / ${losses} 负 / ${pushes} 平,净 ${net},破产 ${bankruptcies} 次)。{{owner}}余额:${ownerChips}(${ownerWins} 胜 / ${ownerLosses} 负 / ${ownerPushes} 平)。`,
  bankStatusOwn: (chips: number) => `你的余额 ${chips}`,
  // ── 状态 ──
  statusNoGame: '还没开局({{owner}}在面板选庄后开始)。',
  statusYouDealer: '你是庄家(机械银行,引擎按规则替你打),{{owner}}是闲家。',
  statusYouPlayer: '你是闲家,{{owner}}是庄家。',
  statusIdle: '等开下一手',
  statusBettingYou: '等你(闲家)下注',
  statusBettingOwner: '等{{owner}}(闲家)下注',
  statusActingYou: '等你(闲家)要牌/停牌/加倍',
  statusActingOwner: '等{{owner}}(闲家)要牌/停牌/加倍',
  statusInsuranceYou: '等你(闲家)决定保险',
  statusInsuranceOwner: '等{{owner}}(闲家)决定保险',
  statusRound: (round: number, lastBet: number) => `第 ${round} 手(上一手押 ${lastBet})。`,
  statusRoundZero: '还没打过。',
  statusChips: (ai: number, owner: number, start: number, minBet: number, maxBet: number, soft: string) =>
    `你的筹码:${ai};{{owner}}筹码:${owner}(起始 ${start},最小注 ${minBet},单手上限 ${maxBet},庄家${soft})。`,
  dealerSoftStands: '软 17 停(S17)',
  dealerSoftHits: '软 17 也补(H17)',
  statusBet: (bet: number) => `底注 ${bet}。`,
  statusDealerRevealed: (cards: string, total: number) => `庄家手(已亮):${cards}(${total})。`,
  statusDealerUpcard: (card: string) => `庄家明牌:${card},暗牌未翻。`,
  bettingTurn: (minBet: number, maxBet: number, balance: number, bank: number) =>
    `轮到你下注。你是闲家,{{owner}}坐庄。最小注 ${minBet},单手上限 ${maxBet},你的余额 ${balance},{{owner}}的银行 ${bank};押注不能超过两边较小的那个。用 casino_player 的 bet 开手。`,
  statusHandLine: (mark: string, cards: string, total: number, soft: boolean, bet: number, doubled: boolean, stood: boolean) =>
    `${mark}闲家手:${cards}(${total}${soft ? ' 软' : ''}),押 ${bet}${doubled ? '(已加倍)' : ''}${stood ? '(已停)' : ''}`,
  statusHandCurrentMark: '[当前]',
  statusInsuranceNote: (insurance: number, resolved: string) => (insurance > 0 ? `,保险 ${insurance}${resolved}` : ''),
  insurancePending: '待定',
  insuranceLostNote: '已输',
  insuranceWonNote: '已赢',
  ownerHandInProgressLabel: '{{owner}}的手还在进行。',
  yourHandInProgressLabel: '手还在进行。',
  holeHiddenNote: '暗牌未翻。',
  dealerUpcardNote: (card: string) => `庄家明牌:${card},暗牌未翻。`,
  // ── 历史 ──
  noHistoryYet: '还没有记录。',
  historyTitle: (n: number) => `最近 ${n} 手:`,
  historyLine: (i: number, round: number, dealer: string, bet: number, insurance: number, insuranceWon: boolean, playerCards: string, dealerCards: string, delta: string) =>
    `${i}. 第${round}手 庄:${dealer} 押 ${bet}${insurance > 0 ? `,保险 ${insurance}${insuranceWon ? '(赢)' : '(输)'}` : ''},闲家 ${playerCards} 对 庄家 ${dealerCards} — 闲家净 ${delta}`,
  historyDealerYou: '你',
  historyDealerOwner: '{{owner}}',
  // ── 提示(回执尾部) ──
  playerNextHint: '接下来用 casino_player 继续。',
  playerActingHint: '接下来用 casino_player 的 hit / stand / double;停牌后庄家按规则自动打完。',
  // ── 德州扑克 ──
  holdemPhaseName: { preflop: '翻牌前', flop: '翻牌', turn: '转牌', river: '河牌', runout: '发牌中', idle: '等下一手' },
  holdemStatusTurnYou: '轮到你行动(弃/过/跟/下注/加注)。',
  holdemStatusTurnOwner: '轮到{{owner}}行动。',
  holdemStatusHead: (round: number, phase: string, buttonLabel: string, turnLabel: string) =>
    `第 ${round} 手 · ${phase} · 庄位(小盲):${buttonLabel} · ${turnLabel}`,
  holdemStatusBlinds: (sb: number, bb: number, cap: number) => `盲注 ${sb}/${bb},单街投入封顶 ${cap}。`,
  holdemStatusPot: (pot: number, aiCommitted: number, playerCommitted: number) =>
    `底池 ${pot}(累计投入:你 ${aiCommitted},{{owner}} ${playerCommitted})。`,
  holdemYourHole: (cards: string) => `你的底牌:${cards}。`,
  holdemCommunity: (cards: string) => `公共牌:${cards}。`,
  holdemCommunityEmpty: '公共牌还没发。',
  holdemOwnerHoleHidden: (n: number) => `{{owner}}底牌 ${n} 张(背面)。`,
  holdemOwnerHoleShown: (cards: string) => `{{owner}}底牌(已亮):${cards}。`,
  holdemStatusChips: (ai: number, owner: number) => `筹码:你 ${ai} — {{owner}} ${owner}。`,
  holdemActionLogTitle: '本手公开行动线:',
  holdemActBlindName: '盲注',
  holdemActFoldName: '弃牌',
  holdemActCheckName: '过牌',
  holdemActCallName: '跟注',
  holdemActBetName: '下注',
  holdemActRaiseName: '加注',
  holdemActionLogLine: (phase: string, actor: string, action: string, amount: string) => `${phase} ${actor}${action}${amount ? ` ${amount}` : ''}`,
  holdemOpponentFacts: (folded: number, faced: number, continued: number) => `本场对手面对下注的反应:弃牌 ${folded}/${faced},继续 ${continued}/${faced}(仅记录成功决策,不据此推断策略)。`,
  // ── 施压记录:只记 AI 主动下注/加注过的对局的结果,不判断意图,弃牌局不涉及牌力。──
  holdemCatName: ['高牌', '一对', '两对', '三条', '顺子', '同花', '葫芦', '四条', '同花顺'],
  holdemPressureMadeCount: (name: string, won: number, lost: number, tied: number) => `${name} ${won}胜${lost}负${tied ? `、${tied}平` : ''}`,
  holdemPressureFacts: (hands: number, wonByFold: number, foldedLater: number, showdown: number, won: number, lost: number, tied: number, made: string, reliable: boolean) =>
    `本场施压记录(你主动下注/加注过的对局,只记结果):共 ${hands} 手——对手弃牌收池 ${wonByFold}、你随后弃牌 ${foldedLater}、进入摊牌 ${showdown}(赢 ${won}、被更强牌击败 ${lost}、平分 ${tied})${made ? `;摊牌时你的成牌:${made}` : ''}。${reliable ? '' : '样本较少,不作强结论。'}`,
  holdemPressureHandOutcome: {
    wonByFold: '对手弃牌,你收池',
    foldedLater: '你随后弃牌',
    showdownWon: '摊牌获胜',
    showdownLost: '摊牌被更强牌击败',
    showdownTied: '摊牌平分',
  },
  holdemPressureHandNote: (outcome: string) => `施压记录:本手你主动下注/加注过——${outcome}。`,
  holdemHandOver: '这一手已经结束了,等{{owner}}发下一手。',
  holdemDealFirst: '还没发牌,{{owner}}点「发下一手」开始。',
  holdemDealing: '牌正在发,稍等。',
  holdemNotYourTurn: '还没轮到你行动。',
  holdemNotYourTurnOwner: '现在还轮不到{{owner}}行动。',
  holdemNothingToCall: '没有注要跟。',
  holdemCannotCheck: '有注要跟,不能过牌。',
  holdemBetNotInteger: '下注或加注金额必须是正安全整数，单位为筹码。',
  holdemBetIsRaise: '本街已有下注,用 raise 而不是 bet。',
  holdemOptions: (gap: number, actions: string) => `本街差额 ${gap}，可选动作: ${actions}。`,
  holdemCallOdds: (pot: number, pay: number, pct: string) =>
    `底池赔率（可争夺底池:实付）${pot}:${pay}；若之后不再投入，跟注保本需约 ${pct}% 胜率（平局算半胜；不是对手胜率估计）。`,
  holdemSpr: (stack: number, spr: string) => `跟注后 SPR ${spr}（有效剩余筹码 ${stack} ÷ 可争夺底池；无需跟注时取当前值）。`,
  holdemScaleExamples: (examples: string) => `底池尺度示例（非行动建议；按跟注后的可争夺底池计算）：${examples}。`,
  holdemScaleBet: (fraction: string, amount: number) => `${fraction} 池 bet ${amount}`,
  holdemScaleRaise: (fraction: string, amount: number, additional: number) => `${fraction} 池 raise 到 ${amount}（本街总额，本次再付 ${additional}）`,
  holdemBetUnit: 'amount 为下注额',
  holdemRaiseUnit: 'amount 为本街投入总额',
  holdemShortOnly: '仅可不足额全押',
  holdemClosed: { opponent: '对方已全押', stack: '筹码不足以加注', cap: '本街投入已达封顶', minimum: '最小加注超过本街封顶' },
  holdemBetTooSmall: (min: number) => `下注至少 ${min}(大盲)。`,
  holdemBetOverCap: (cap: number) => `本街投入封顶 ${cap}。`,
  holdemBetOverBalance: (avail: number) => `你的余额只够 ${avail}。`,
  holdemRaiseTooSmall: (minTo: number) => `加注至少到 ${minTo}(现注 + 最小加注增量)。`,
  holdemRaiseIsBet: '这一街还没有人下注,用 bet 而不是 raise。',
  holdemFacingAllIn: '对方已全押,只能 call 或 fold。',
  holdemActionFold: (who: string) => `${who}弃牌。`,
  holdemActionCheck: (who: string) => `${who}过牌。`,
  holdemActionCall: (who: string, pay: number, allin: string) => `${who}跟注 ${pay}${allin}。`,
  holdemActionBet: (who: string, amt: number, allin: string) => `${who}下注 ${amt}${allin}。`,
  holdemActionRaise: (who: string, to: number, allin: string) => `${who}加注到 ${to}${allin}。`,
  holdemAllInMark: '(全押)',
  holdemBlindsPosted: (sb: number, sbWho: string, bb: number, bbWho: string, buttonLabel: string) =>
    `盲注:小盲 ${sb}(${sbWho}),大盲 ${bb}(${bbWho});庄位在${buttonLabel}。`,
  holdemNewHand: (round: number, sb: number, bb: number, buttonLabel: string) =>
    `德州第 ${round} 手开始:盲注 ${sb}/${bb},庄位(小盲)在${buttonLabel}。`,
  holdemTurnNotify: (round: number, phase: string, pot: number) =>
    `轮到你在德州扑克行动(第 ${round} 手,${phase}):底池 ${pot}。底牌与牌面见下,直接用 holdem_act 行动。`,
  holdemActReceipt: (actionText: string, cards: string, community: string, pot: string, next: string) =>
    `你${actionText} 你的底牌:${cards}。公共牌:${community}。${pot}${next}`,
  holdemNextYouAct: '接下来还是你行动,用 holdem_act 继续。',
  holdemNextOwnerAct: '等{{owner}}行动。',
  holdemNextStreetDealt: (street: string, cards: string) => `${street}发出:${cards}。`,
  holdemResultFold: (round: number, winnerLabel: string, pot: number, delta: string, aiChips: number, ownerChips: number, board: string) =>
    `第 ${round} 手:${winnerLabel}收下底池 ${pot}(${delta})。公共牌 ${board}。筹码:你 ${aiChips} — {{owner}} ${ownerChips}。`,
  holdemResultShowdown: (round: number, yourMade: string, ownerMade: string, board: string, winnerLabel: string, pot: number, delta: string, aiChips: number, ownerChips: number) =>
    `第 ${round} 手摊牌:你 ${yourMade},{{owner}} ${ownerMade};牌面 ${board}。${winnerLabel}底池 ${pot}(${delta})。筹码:你 ${aiChips} — {{owner}} ${ownerChips}。`,
  holdemYouWinPot: '你赢下',
  holdemBadHandLimit: '手数上限要填 1–999 的整数;留空 = 不限。',
  holdemMatchOver: (hands: number, aiChips: number, ownerChips: number) =>
    `本场德州已打满 ${hands} 手,到此结束。筹码:你 ${aiChips} — {{owner}} ${ownerChips}。`,
  // 「你现在的牌」:成牌与听牌由引擎识别(模型在 7 张里挑最强 5 张、数听牌张数容易出错)。
  holdemInsightMade: (name: string, playsBoard: boolean) => `你现在的成牌:${name}${playsBoard ? '(与公共牌相同,对手也有同样的牌)' : ''}。`,
  holdemInsightFlushDraw: (outs: number) => `同花听牌:再来一张同花色就成同花(还有约 ${outs} 张能成)。`,
  holdemInsightStraightDraw: (open: boolean, outs: number) => `${open ? '两头顺听牌' : '卡顺听牌'}:再来一张就成顺子(还有约 ${outs} 张能成)。`,
  holdemInsightPreflop: (pair: boolean, suited: boolean) => `翻牌前:${pair ? '口袋对子' : suited ? '同花底牌' : '杂色底牌'}。`,
  holdemOwnerWinsPot: '{{owner}}赢下',
  holdemSplitPot: '双方平分',
  holdemSplitNote: '(平分底池)',
  holdemMadeName: (cat: number, r: string[]) =>
    cat === 8 ? `同花顺(${r[0]} 高)`
      : cat === 7 ? `四条 ${r[0]}`
        : cat === 6 ? `葫芦(${r[0]} 带 ${r[1]})`
          : cat === 5 ? `同花(${r[0]} 高)`
            : cat === 4 ? `顺子(${r[0]} 高)`
              : cat === 3 ? `三条 ${r[0]}`
                : cat === 2 ? `两对 ${r[0]} 和 ${r[1]}`
                  : cat === 1 ? `一对 ${r[0]}`
                    : `高牌 ${r[0]}`,
  holdemHistoryTitle: (n: number) => `最近 ${n} 手德州:`,
  holdemHistoryLine: (i: number, round: number, winnerLabel: string, by: string, pot: number, delta: string) =>
    `${i}. 第${round}手 ${winnerLabel}${by === 'fold' ? '(弃牌)' : '(摊牌)'} 底池 ${pot} — 净 ${delta}`,
  holdemPotNote: (pot: number) => `底池 ${pot}。`,
  matchResetBusy: '这一手还没打完,等结算后再归档重开。',
  // ── 面板动作错误(部署语言) ──
  handNotFinished: '这一手还没打完。',
  matchResetDealerPlaying: '庄家正在按规则打牌,等这一手结算完再归档重开。',
  errNewgameDealerArg: '庄家要写 ai、player 或 random。',
  errAINotWaiting: '现在没有在等 AI。',
  casinoInvite: '月下牌桌空着呢。主动邀请{{owner}}来玩一局:在聊天里自然地提起牌桌,提议玩 21 点、抽鬼牌或德州扑克之一,说说你为什么想玩这个;可以顺带提一句目前的战绩(筹码或胜场)。别自作主张开局,主人答应后等他自己在面板上选游戏,或询问他想玩哪个再等他点头。一次就好,别反复催。',
  sessionArchived: (game: string, rounds: number, winnerLabel: string) => `主人在面板上选择不继续上一局,${game}的未完对局已作废归档(共 ${rounds} 手/局,按筹码算${winnerLabel});筹码不清零。这一局没什么好复盘的,主人重新开了新局。`,
  statusPausedGames: (names: string) => `桌上还有没打完的对局:${names}。主人在面板上打开对应游戏时可以继续或重新开始。`,
  errNothingToResume: '那个游戏没有可以继续的对局。',
  // ── 玩法全书(按需读,不常驻 system 前缀):由 casino_table 的 rules 动作取回 ──
  rulesBlackjackBrief: '21 点的完整规则在你的环境提示词里(常驻),这里不再重复;要点速记:闲家先动,可 bet/hit/stand/double/split/insurance/surrender;庄家按引擎死规则打(不足 17 必补);黑杰克 1.5 倍。',
  // ── 21 点基本策略表:随规则书按需取;表由 blackjack-strategy.ts 按桌规算出,嵌在 blackjack-chart.ts ──
  rulesNudgeBlackjackChart: ' 基本策略表(按本桌规则算好的)不在常驻提示里:用 casino_table 的 rules 动作(game:"blackjack")取一次,要牌/停牌/加倍/分牌/投降该选哪个都查得到。',
  rulesBlackjackChartTitle: (dealer: string) => `【21 点基本策略表】按本桌规则算出:单副牌,${dealer};任意两张可加倍(分牌后也可以),同点对子只能分一次,投降只在起手、没分过牌的那一手。`,
  rulesBlackjackChartDealerStand: '庄家软 17 停牌',
  rulesBlackjackChartDealerHit: '庄家软 17 也补牌',
  rulesBlackjackChartLegend: '列 = 庄家明牌 A 2 3 4 5 6 7 8 9 10。H 要牌,S 停牌,D 加倍,P 分牌,R 投降(不能投降时改为要牌),r 投降(不能投降时改为停牌)。',
  rulesBlackjackChartHow: '起手两张同点,先看「对」行;有 A 记 11 的,看「软」行;其余看「硬」行(点数)。要过一张牌之后只看「硬」「软」行,那时已经不能加倍、分牌。',
  rulesBlackjackChartHard: '硬',
  rulesBlackjackChartSoft: '软',
  rulesBlackjackChartPair: '对',
  // ── 21 点基本策略参考(行动回执与结算复盘;只是参考,不是命令) ──
  blackjackHandKind: { hard: '硬', soft: '软', pair: '对' },
  blackjackBaseAction: { hit: '要牌', stand: '停牌', double: '加倍', split: '分牌', surrender: '投降' },
  blackjackCoachLine: (hand: string, up: string, action: string, code: string) => `基本策略参考(按本桌规则查表,仅供参考,不是命令):${hand} 对 ${up} → ${action}(${code})。`,
  blackjackCoachInsurance: '基本策略参考(仅供参考,不是命令):保险不买(amount 0)。',
  blackjackCoachDeviation: (hand: string, up: string, chosen: string, base: string, code: string) => `${hand} 对 ${up}:选了${chosen},表为${base}(${code})`,
  blackjackCoachHandSummary: (matched: number, total: number, deviations: string[]) => `本手基本策略一致:${matched}/${total}${deviations.length ? `;偏离基准 ${deviations.length} 步:${deviations.join(';')}` : ''}。`,
  blackjackCoachMatchSummary: (matched: number, total: number) => `本场基本策略一致:${matched}/${total}。`,
  blackjackHistoryCoach: (matched: number, total: number) => `(基本策略 ${matched}/${total})`,
  // ── 胜率参考与 AI 自估胜率复盘 ──
  blackjackOddsLine: (win: number, push: number, lose: number, bust: number) => `胜率参考(按未见牌和庄家明牌算,仅供参考):现在停牌 赢 ${win}%、平 ${push}%、输 ${lose}%;再要一张爆牌 ${bust}%。`,
  holdemEquityLine: (equity: number, tie: number) => `胜率参考(对手按未见牌里随机两张估算,平局算半胜):约 ${equity}%(其中平局 ${tie}%)。`,
  invalidWinRate: 'winRate 要填 0 到 100 的数字(你对当前手胜率的自估百分比);不想填就不带这个参数。',
  winRateEstimateHand: (predicted: number, actual: number) => `胜率自估:本手估 ${predicted}%,实际 ${actual}%(赢=100/平=50/输=0)。`,
  winRateEstimateMatch: (samples: number, predicted: number, actual: number) => `本场胜率自估:${samples} 手,平均自估 ${predicted}%,实际 ${actual}%。`,
  winRateEstimateRound: (predicted: number, actual: number) => `胜率自估:本局估 ${predicted}%,实际 ${actual}%(赢=100/平=50/输=0)。`,
  winRateEstimateRounds: (samples: number, predicted: number, actual: number) => `本场胜率自估:${samples} 局,平均自估 ${predicted}%,实际 ${actual}%。`,
  // ── 自我记录近况(跨场档案摘要;只给事实,不是命令) ──
  selfReviewBlackjack: (hands: number, matched: number, decisions: number, deviation: string | null, estimate: string | null) =>
    `近况(21点自我记录,最近 ${hands} 手):基本策略一致 ${matched}/${decisions}${deviation ? `;最常偏离 ${deviation}` : ''}${estimate ? `;${estimate}` : ''}。`,
  selfReviewDeviation: (hand: string, up: string, chosen: string, base: string, code: string, count: number) =>
    `${hand} 对 ${up} 选${chosen}(表 ${base},${code})×${count}`,
  selfReviewEstimate: (samples: number, predictedPct: number, actualPct: number, maePct: number, msePctSquared: number, reliable: boolean, buckets: string) => `胜率自估 ${samples} 次,平均估 ${predictedPct}%,实际 ${actualPct}%,MAE ${maePct} 个百分点,MSE ${msePctSquared} 平方百分点;${reliable ? '样本数达到参考门槛' : '样本较少,不作强结论'};分桶 ${buckets}`,
  selfReviewHoldem: (hands: number, wins: number, splits: number, losses: number, net: string, estimate: string | null) =>
    `近况(德州自我记录,最近 ${hands} 手):赢 ${wins} / 平 ${splits} / 负 ${losses},净 ${net}${estimate ? `;${estimate}` : ''}。`,
  selfReviewOldMaid: (games: number, wins: number, losses: number, estimate: string | null) =>
    `近况(抽鬼牌自我记录,最近 ${games} 局):赢 ${wins} / 负 ${losses}${estimate ? `;${estimate}` : ''}。`,
  selfReviewHanafuda: (rounds: number, wins: number, draws: number, losses: number, estimate: string | null) =>
    `近况(花札自我记录,最近 ${rounds} 局):赢 ${wins} / 平 ${draws} / 负 ${losses}${estimate ? `;${estimate}` : ''}。`,
  selfReviewItemb: (rounds: number, wins: number, carries: number, losses: number, estimate: string | null) =>
    `近况(21点道具版自我记录,最近 ${rounds} 局):赢 ${wins} / 滚存 ${carries} / 负 ${losses}${estimate ? `;${estimate}` : ''}。`,
  rulesNoGameOnTable: '桌上现在没有进行中的游戏。先在面板开局,或带 game 参数(blackjack/oldmaid/holdem/hanafuda)再查。',
  rulesNudgeTail: (game: string) => ` 规则书不在本消息里:这是你本次运行第一次玩${game === 'oldmaid' ? '抽鬼牌' : game === 'holdem' ? '德州扑克' : game === 'itemb' ? '21点道具版' : '花札'}——开局前用 casino_table 的 rules 动作(game:'${game}')取一次完整规则,之后照常玩。`,
  rulesOldMaid: '点「抽鬼牌」开局:整副 52 张洗匀后,先随机藏起一张,谁也不给——它同点的同伴就成了「鬼牌」,藏在牌局里,双方都不知道鬼牌是哪张。剩下的 51 张轮流发完,双方先弃掉手里成对的牌,之后轮流传抽:轮到你时用 `oldmaid_draw` 从{{owner}}手中随机抽一张,抽到的牌与自己手牌同点就立刻成对弃掉;{{owner}}的回合则在面板上点你的一张背面牌抽走——他挑哪个位置、抽走了什么,你都不知道,只会看到自己的手牌少了一张。谁先把手抽空谁赢,最后剩在输家手里的必然是那张同点落单的鬼牌;终局时桌上会亮出开局藏的那张牌,一局的心理战就此揭晓。桌面中间会展示最近弃掉的对子,可以据此推理{{owner}}手里还留着什么、鬼牌落在谁那边;弃牌堆里没出现过的点数才可疑。结束后手牌与弃对留在桌上,下一局重新藏牌、重新发。想记录自己对赢下本局胜率的判断时,可在 oldmaid_draw 带可选的 winRate(0–100);终局会对照实际胜负复盘(赢=100/输=0)并累计本场校准,不影响规则与赔付。',
  rulesHoldem: (maxBet: number, bigBlind: number) => `点「德州扑克」开局:两人单挑,各发 2 张底牌(只有你自己看得见),5 张公共牌逐街翻开,各组合出最强 5 张定胜负。每一手由{{owner}}点「发下一手」开始:庄位自动押小盲、对方押大盲,庄位每手轮换(第一手在{{owner}}那边);翻牌前庄位先行动,翻牌、转牌、河牌反过来——非庄位先行动,庄位永远后手。动作用 holdem_act:fold 弃牌、check 过牌、call 跟注、bet 下注、raise 加注(bet/raise 必须带 amount:bet 是下注额,raise 是本街投入到的总额)。这是限注桌:单街投入封顶 ${maxBet},最小加注 = 现注 + 加注增量,大盲 ${bigBlind};本街注额到封顶后不能再常规加注,只能跟注、弃牌,或不足额全押(筹码不够最小加注时,全押到全部余额仍算合法加注)。一方全押后直接发完公共牌摊牌;比牌从高牌到同花顺,A 还能当 A-2-3-4-5 的轮子用;弃牌局不亮弃牌方的底牌,平局平分底池。轮到你时收到 holdem.turn 事件:先用 casino_table 看自己的底牌、公共牌、要跟多少,再决定。单挑德州要打宽打凶——大多数手牌都该跟或加,白扔盲注最亏;但位置和对手的反应也要读。翻牌后回执与状态会附成牌/听牌事实和一行「胜率参考」(对手按未见牌里随机两张估算的摊牌胜率,平局算半胜)——只给参考,不是命令;想记录自己的判断时,holdem_act 可带可选的 winRate(0–100),结算会复盘自估与实际结果的校准,不影响规则与赔付。{{owner}}的每个动作都会以 holdem.action 送到你面前:他加注吓人还是真有货,看几手就知道了。每收到一条 holdem.result 必须先回应这一手(一两句:怎么打的、什么心情),赢讲输也讲,别上头。牌桌上的输赢留在牌桌上。`,
  rulesHanafuda: '点「花札」开局:整副 48 张(12 个月 × 4 张)洗匀,你 8 张手牌、场中 8 张明牌、山札 24 张;面板上月牌直接画着花札图样,月份就是"花色"——**配对只看月份,不看图案**。轮到你时用 `casino_table` 看你的手牌与场牌,再用 `hanafuda_act` 的 play(带 index)打一张:与场牌同月即收走(场同月两张时要你 pick 选收哪张,三张成摞一次全收),随后引擎替你翻山札同样配对。收取让役分增加时你会收到决策通知:`koikoi` 继续搏更高役(被对方反超收手则对方翻倍),或 `stop` 收手把役分换成筹码。役:五光 15 / 雨四光 8 / 四光 8 / 三光 6;猪鹿蝶(7♥10♥6♥)、赤短(A♦2♦3♦)、青短(6♦9♦10♦)各 5 并随收集加文;花见酒(3♠+9♥)/ 月见酒(8♠+9♥);短册 5 张 / 种 5 张 / 粕 10 张起各 1 文每多 1 张加 1;**菊上杯 9♥ 既算种也可当粕**。收手 7 文以上翻倍;默认 3 局比累计文,文差直接换算筹码,流局零分重来。你的手牌与收集区看得到,{{owner}}的手牌只有张数——用场牌与弃牌推理他手里还有什么。想记录自己对赢下本局胜率的判断时,可在 hanafuda_act 带可选的 winRate(0–100);每局结算会对照实际(赢=100/平=50/输=0)复盘并累计本场校准,不影响规则与赔付。',
  errAgainOnlyFinished: '这一局还没打完,打完才能再来一局。',
  errUnknownActionPanel: (action: string) => `未知动作 ${action}.`,

  // ── 21点道具版(itemb) ──
  statusGameItemb: '【21点道具版】',
  rulesItemb: `点「21点道具版」开局——这是比普通 21 点更凶的赌桌:每局开局抽签定庄闲(各一半),第 N 局双方各往注金池投 10×N 筹码(逐局递增),一方筹码清零整场结束。双方各发两张:一张明牌全场可见,一张暗牌只有自己能看(对局结束才揭开)。首局双方各免费得 1 件道具;第 2 局起,每局抽牌前桌面陈列 3 件道具,你可用 \`casino_itemb\` 的 shop 动作(带 ids 一次买 1–3 件;不带 ids 即不买),手上最多同时持 3 件,超了用 discard(带 index)弃掉。道具全程公开陈列,但**用不用、用哪件完全保密**。每个决策周期:双方同时密封提交抽/停/弃(draw/stand/fold)——**有人弃牌,这一手直接判他输、注金池归对方、不开牌也不用道具**;没人弃则各自按选择抽牌(抽到的牌默认公开),接着进入道具阶段:双方各用 0–2 件道具(用 use,密封),收齐后按**庄家优先**判定,庄家道具若把闲家打成爆牌,闲家的道具照常消耗但无效。道具用完开牌(照明牌与新抽的牌,暗牌仍盖),然后进入加注环节:庄家先选加注(raise 带 amount,10 到 min(2×本局底注, 自己筹码))或放弃(raise 不带 amount),庄家放弃才轮到闲家;被加注方用 call 带 call:true 跟注(不够则全部押上 all-in、本周期不再加注)或 call:false 不跟(注金池归加注方)。每次开牌最多一轮加注。双方都停牌或有人爆牌→揭暗牌结算;**点数相同庄家判负**;双方同时爆牌则注金池滚存下一局。道具 10 件:20 档迷雾(本次抽的牌盖暗)、蜡烛(下局底注−10)、刮刮乐(随机 0–50);40 档打火机(一张牌+1,对 10 及以上无效)、威士忌(一张牌−1,对 10 以上无效、10 可减成 9)、大乐透(0–100)、放大镜(看对方一张暗牌,内容只有你知道、永不公开);80 档胶水(本次抽牌重抽两张选一)、魔术帽(按位置跟对方换一张牌,改造跟着牌走,换来的牌你能看见)、黄金筹码(本回合庄家必加≥100;你若坐庄则加注=100+你的加注量,你若为闲可无视本次跟注)。想记录自己对赢下本局胜率的判断时,可在 casino_itemb 的动作里带可选的 winRate(0–100);每局结算会对照实际(赢=100/平=50/输=0,滚存算平)复盘并累计整场校准,不影响规则与赔付。用 \`casino_itemb\` 的 rules 可随时取这份全文。`,
  itembTurnNotify: (action: string) => `轮到你在 21 点道具版行动了(${action})。局面见下,直接用 casino_itemb 提交。`,
  // 道具版每局随机定庄:座位用「你 / {{owner}}」点名,庄家/闲家只是本局角色,不能当座位代称。
  itembStatusHead: (round: number, bankerIsYou: boolean, baseBet: number, pot: number) => `第 ${round} 局;庄家:${bankerIsYou ? '你' : '{{owner}}'};本局底注 ${baseBet};注金池 ${pot}。`,
  itembStatusChips: (ai: number, player: number) => `筹码:你 ${ai} — {{owner}} ${player}。`,
  itembStatusCards: (mine: string, opp: string) => `你的牌:${mine};对方明牌:${opp}(暗牌进行中不亮)。`,
  itembStatusTotal: (total: number, soft: boolean, bust: boolean) => `你的合计:${total}${soft ? '(软:其中一张 A 可按 11 计)' : ''}${bust ? ',已爆牌' : ''}。`,
  itembStatusOppTotal: (total: number, hidden: number) => hidden > 0 ? `对方明牌合计:${total}(另有 ${hidden} 张暗牌未亮)。` : `对方明牌合计:${total}(没有未亮的牌)。`,
  itembStatusBust: (pct: number) => `再抽一张会爆牌的概率:${pct}%(按牌靴剩余精确计算)。`,
  itembStatusItems: (mine: string, opp: string) => `你的道具:${mine || '无'};对方手上的道具(公开陈列):${opp || '无'}。`,
  // 加注/跟注只在该轮到谁时出现:金额、上限与黄金筹码的强制都由引擎给出,不让模型自己推。
  itembStatusRaise: (cap: number, forced: boolean, bankerBonus: boolean) => forced
    ? `加注:黄金筹码生效,你必须加注——声明 10–${cap},实际投入${bankerBonus ? '是 100 加你的声明额' : '不低于 100'}(至多你的全部筹码)。`
    : `加注:可加 10–${cap},或放弃不加(放弃后由对方决定加不加)。`,
  itembStatusCall: (amount: number, chips: number, pot: number) => `需跟:${amount}(你的筹码 ${chips},不够则全部押上算全押)。不跟则本局注金池 ${pot} 归对方;足额跟注后底池为 ${pot + amount}。`,
  itembStatusTurn: '轮到你:用 casino_itemb 提交。',
  itembStatusWait: '等对方提交。',
  itembBuyOk: (names: string, cost: number) => `买下 ${names},花了 ${cost} 筹码。`,
  itembDiscardOk: (name: string) => `弃掉 ${name}。`,
  itembCommitOk: (phase: string) => `${phase}已密封提交,等对方。`,
  itembResult: (youWin: boolean, reason: string, pot: number, ai: number, player: number) => `${youWin ? '你' : '{{owner}}'} 赢下 ${pot} 筹码(${reason})。筹码:你 ${ai} — {{owner}} ${player}。`,
  itembCarry: (pot: number) => `双方同时爆牌,${pot} 筹码滚存下一局。`,
  itembMatchOver: (winner: string) => `整场结束:${winner}。面板可再来一场。`,
  itembErrPhase: (want: string) => `现在是${want}阶段,别的动作要等轮到。`,
  itembErrNoItem: (name: string) => `你没有 ${name} 这件道具。`,
  itembErrBadIndex: '道具或手牌索引不对。',
};

export type ModelText = typeof zh;

const en: ModelText = {
  statusGameBlackjack: '[Blackjack]',
  statusGameOldMaid: '[Old Maid]',
  statusGameHoldem: '[Texas Hold\'em]',
  statusGameHanafuda: '[Hanafuda Koi-Koi]',
  hanafudaNewRound: (round, rounds) => `Hanafuda round ${round} of ${rounds} starts: 8-card hand, 8 field cards; pairs match by month only — form a yaku, then stop or call koikoi.`,
  hanafudaTurnNotify: 'Your turn to play a card in Hanafuda: check your hand and the field with casino_table, then use hanafuda_act play (with index) — a matching field card is taken automatically and the engine draws your deck card; after forming a yaku you get the koikoi/stop prompt.',
  hanafudaDecideNotify: 'You formed a yaku: use hanafuda_act koikoi to keep going (if overtaken the opponent doubles) or stop to bank your points.',
  hanafudaStatusHead: (round, rounds) => `round ${round}/${rounds}`,
  hanafudaStatusScore: (ai, owner, matchAi, matchOwner) => `Points: you ${ai} — {{owner}} ${owner}; match totals: you ${matchAi} — {{owner}} ${matchOwner}.`,
  hanafudaStatusCounts: (al, at, an, ak, pl, pt, pn, pk) =>
    `Collected: you L${al}/S${at}/T${an}/C${ak} — {{owner}} L${pl}/S${pt}/T${pn}/C${pk}.`,
  hanafudaStatusHands: (aiHand, ownerCount, field, deckCount) => `Your hand (${aiHand.length}): ${aiHand.join(' ') || '—'}; {{owner}} holds ${ownerCount} face-down; field (${field.length}): ${field.join(' ') || '—'}; deck ${deckCount}.`,
  hanafudaStatusYaku: (yaku) => `Current yaku: ${yaku}.`,
  hanafudaStatusChips: (ai, owner) => `Chips (this game): you ${ai} — {{owner}} ${owner}.`,
  hanafudaStatusTurnYou: 'Your turn to play (hanafuda_act play).',
  hanafudaStatusTurnOwner: "{{owner}}'s turn to play.",
  hanafudaStatusDecideYou: 'You formed a yaku: hanafuda_act koikoi or stop.',
  hanafudaStatusDecideOwner: '{{owner}} formed a yaku and is deciding.',
  hanafudaMatchDone: (matchAi, matchOwner) => `Match over: you ${matchAi} — {{owner}} ${matchOwner} points.`,
  hanafudaBadIndex: (count) => `index must be between 0 and ${count - 1} (hand has ${count} cards).`,
  hanafudaPickPrompt: (cardA, cardB) => `Two matching field cards: index 0 = ${cardA}; index 1 = ${cardB}. Use hanafuda_act pick to take one; the other stays on the field.`,
  hanafudaNothingToPick: 'There is no field-card pick to make right now.',
  hanafudaNothingToDecide: 'There is no yaku decision to make right now.',
  hanafudaNotYourPhase: 'Not the play phase (settle the pick or decision first).',
  hanafudaNotYourTurn: 'Not your turn yet.',
  hanafudaUnknownAct: 'hanafuda_act action must be play / pick / koikoi / stop.',
  hanafudaYakuFormed: (yaku, score) => `Yaku formed: ${yaku} (${score} points now). Koikoi for more, or stop to bank it?`,
  hanafudaNoYakuPass: 'No yaku — continue to the next turn.',
  hanafudaRevealed: (round, card) => `Round ${round} deck reveal: ${card}.`,
  hanafudaCollectDetail: (self, owner) => `Your captures: lights ${self[0]}; animals/items ${self[1]}; ribbons ${self[2]}; chaff ${self[3]}.\n{{owner}}’s captures: lights ${owner[0]}; animals/items ${owner[1]}; ribbons ${owner[2]}; chaff ${owner[3]}.`,
  hanafudaNotation: 'Notation: ♠ light, ♥ animal/item, ♦ ribbon, ♣ chaff. Months: A pine, 2 plum, 3 cherry, 4 wisteria, 5 iris, 6 peony, 7 bush clover, 8 pampas grass, 9 chrysanthemum, 10 maple, J willow, Q paulownia. Match by rank/month; ♥9 (sake cup) also counts towards chaff yaku.',
  hanafudaKoikoiCalled: 'Koikoi! Play on — if the opponent overtakes and stops, they double.',
  hanafudaKoikoiNoHand: 'Your hand is empty, so koikoi can only drag this round into a draw (throwing away your yaku points) — settled as a stop instead.',
  hanafudaMatchOver: 'The Hanafuda match is over; start a new one from the panel.',
  hanafudaRoundResult: (round, winner, score, matchAi, matchOwner, aiChips, ownerChips) =>
    `Hanafuda round ${round}: ${winner}, ${score} points. Match totals: you ${matchAi} — {{owner}} ${matchOwner}. Chips: you ${aiChips} — {{owner}} ${ownerChips}.`,
  hanafudaDrawResult: (round, matchOver) =>
    matchOver ? `Hanafuda round ${round} drawn; that ends the match.` : `Hanafuda round ${round} drawn (nobody stopped); dealing the next round.`,
  hanafudaHistoryTitle: (n) => `The last ${n} Hanafuda rounds:`,
  hanafudaHistoryLine: (i, round, winner, aiScore, ownerScore) =>
    `${i}. round ${round}: ${winner} (you ${aiScore} — {{owner}} ${ownerScore}).`,
  oldMaidTurnYou: (ownerCount) => `Your turn to draw: take one card from {{owner}}'s hand (they hold ${ownerCount}).`,
  oldMaidTurnOwner: (aiCount) => `It is {{owner}}'s turn to draw (you hold ${aiCount}).`,
  oldMaidTurnNotify: (ownerCount) => `Your turn to draw in Old Maid: take one random card from {{owner}}'s hand (they hold ${ownerCount}, face down). Use oldmaid_draw.`,
  oldMaidYourHand: (summary, count) => `Your hand (${count} cards): ${summary}`,
  oldMaidOwnerHand: (count) => `{{owner}}'s hand: ${count} cards (face down).`,
  oldMaidDiscards: (n, summary) => `Discarded pairs: ${n}${summary ? ` (by rank: ${summary})` : ''}.`,
  oldMaidScore: (ai, owner) => `Old Maid wins: you ${ai} — {{owner}} ${owner}.`,
  oldMaidDrawReceipt: (card, ownSummary, ownCount, ownerCount, newPairs) =>
    `You drew ${card}. You now hold ${ownCount} cards (${ownSummary}); {{owner}} has ${ownerCount} left. ${newPairs > 0 ? `That made ${newPairs} pair${newPairs > 1 ? 's' : ''}, discarded.` : 'No pair formed.'}`,
  oldMaidEndLine: (winner, aiCount, ownerCount, aiScore, ownerScore, hidden, ghost) =>
    `Old Maid hand over: ${winner}. The card hidden at the deal was ${hidden} — its rank-mate is the Old Maid${ghost ? `, and the loser is left holding it: ${ghost}` : ''}. Cards at the end — you ${aiCount}, {{owner}} ${ownerCount}. Wins: you ${aiScore} — {{owner}} ${ownerScore}.`,
  oldMaidBadIndex: (count) => `index must be between 0 and ${count - 1} (they hold ${count} cards).`,
  returnedToLobby: 'Back to the lobby — the hand is void (chips untouched).',
  oldMaidOver: (winner) => `The Old Maid hand is over (${winner}).`,
  oldMaidOverAlready: 'This hand is already over.',
  oldMaidNotYourTurn: 'It is not your turn to draw.',
  errNewgameKind: "The game must be blackjack, oldmaid, holdem, or hanafuda.",
  errWrongGame: 'The table is not running that game right now.',
  oldMaidHistoryTitle: (n) => `The last ${n} Old Maid games:`,
  oldMaidHistoryLine: (i, winner) => `${i}. ${winner}.`,
  dealerRole: 'dealer',
  playerRole: 'player',
  handInProgress: 'Your hand is still in progress.',
  ownersHandInProgress: "{{owner}}'s hand is still in progress.",
  noHandDeal: 'No hand in progress; deal first.',
  handSettledDeal: 'That hand is settled; deal to start a new one.',
  notYourTurnAsDealer: 'You are the dealer on this table (a mechanical bank played by the engine); there is no player action for you. The cards on the table are yours to watch.',
  noGameYet: 'No game yet; the player seat opens once {{owner}} picks the dealer on the panel.',
  youAreDealerNote: 'You are the dealer on this table (a mechanical bank played by the engine); there is no player action for you.',
  dealerTurnInProgress: 'The dealer is playing by the table rules; wait for the settlement.',
  decideInsuranceFirst: 'Decide the insurance (or decline it) before playing cards.',
  betFirst: 'Place a bet first; there is nothing to play yet.',
  unknownAction: (action, actions) => `Unknown action ${action}; use ${actions}.`,
  betNotInteger: (raw) => `The bet must be an integer, got ${raw}.`,
  minBetIs: (n) => `The minimum bet is ${n}.`,
  maxBetIs: (n) => `The maximum bet per hand is ${n}.`,
  cannotAffordBet: (chips, bet) => `Your balance is ${chips}; you cannot stake ${bet}.`,
  betPlaced: (amount) => `{{owner}} bets ${amount} and makes you the dealer.`,
  handAlreadyOpen: 'This hand is already open; do not bet twice.',
  doubledOverMax: (n) => `Doubling would exceed the per-hand maximum of ${n}.`,
  doubledOverBalance: (total, chips) => `Doubling would put your total stake at ${total}, over your balance of ${chips}.`,
  doubleTwoCardsOnly: 'Only the first two cards of a hand can be doubled.',
  splitOnceOnly: 'A single split per hand (two hands).',
  splitTwoCardsOnly: 'Only the freshly dealt two cards can be split.',
  splitSameRank: 'Both cards must be of the same rank to split.',
  splitOverLimits: (total, chips) => `Splitting would put the total stake at ${total}, over the maximum or your balance of ${chips}.`,
  splitAcesNote: '; split aces get one card each and stand',
  surrenderFreshOnly: 'Surrender is only available on the fresh first two cards, before any split.',
  notInsuranceTime: 'It is not time to decide the insurance (the dealer must be showing an Ace).',
  insuranceNotInteger: 'The insurance amount must be a non-negative integer; 0 declines.',
  insuranceMaxIs: (n) => `Insurance is at most ${n} (half the bet).`,
  cannotAffordInsurance: (chips, amount) => `Your balance of ${chips} cannot cover ${amount} of insurance.`,
  insuranceBought: (amount) => `{{owner}} buys ${amount} of insurance.`,
  insuranceDeclined: '{{owner}} looks at the dealer upcard, an Ace, and declines the insurance.',
  insuranceDecideFirst: 'Decide the insurance (or decline it) before playing cards.',
  insurancePrompt: (max) => `Dealer shows an Ace: use casino_player's insurance to decide (amount:0 declines, at most ${max}).`,
  insuranceTurn: (max, balance, bank) =>
    `Dealer shows an Ace: you may take insurance, at most ${max} (half the bet). It pays 2:1 if the dealer has blackjack, otherwise it is collected; amount:0 declines. Your balance ${balance}, {{owner}}'s bank ${bank}. Use casino_player's insurance.`,
  ownerBets: (amount) => `{{owner}} bets ${amount} and makes you the dealer.`,
  ownerHits: (card, cards, total, bust) => `{{owner}} hits and draws ${card}: player hand ${cards} (${total}${bust}).`,
  ownerStands: (total, cards) => `{{owner}} stands at ${total} (${cards}).`,
  ownerDoubles: (bet, card, total, bust) => `{{owner}} doubles: the stake is ${bet}, one card ${card}, standing at ${total}${bust}.`,
  ownerSplits: (bet, hand0, hand1, aces) => `{{owner}} splits the pair into two hands of ${bet} each: one ${hand0}, the other ${hand1}${aces}.`,
  ownerInsured: (amount) => `{{owner}} buys ${amount} of insurance.`,
  ownerDeclined: '{{owner}} looks at the dealer upcard, an Ace, and declines the insurance.',
  ownerSurrendered: '{{owner}} surrenders and forfeits half the bet.',
  bustNote: ', busted',
  settleLine: (round, dealer, hands, dealerCards, dealerTotal, dealerBust, delta, aiChips, ownerChips) =>
    `Hand ${round} settled (dealer: ${dealer}). Player ${hands} against dealer ${dealerCards} (${dealerTotal}${dealerBust}). Net ${delta}. Your chips ${aiChips}, {{owner}} ${ownerChips}.`,
  outcomeWin: 'win',
  outcomeLose: 'lose',
  outcomePush: 'push',
  outcomeBlackjack: 'blackjack',
  outcomeBust: 'bust',
  outcomeSurrender: 'surrender',
  dealerBustNote: ', busted',
  matchArchived: (rounds, aiChips, ownerChips, winner, startChips) =>
    `{{owner}} archived this match (${rounds} hands): at the end you held ${aiChips} against {{owner}}'s ${ownerChips}, ${winner}. Both sides start over with ${startChips}; a new match waits for the dealer choice.`,
  matchYouWin: 'you win',
  matchOwnerWins: '{{owner}} wins',
  matchTie: 'a tie',
  reliefOnlyWhenBroke: (chips, minBet) => `Relief is for the broke only: your balance of ${chips} still covers the minimum bet of ${minBet}.`,
  reliefGranted: (startChips, chips, count) => `Relief of ${startChips} has arrived, balance ${chips}; that is your ${count}th bankruptcy. The table keeps no books beyond itself.`,
  bankStatus: (chips, wins, losses, pushes, net, bankruptcies, ownerChips, ownerWins, ownerLosses, ownerPushes) =>
    `Your balance: ${chips} (${wins} won / ${losses} lost / ${pushes} pushed, net ${net}, ${bankruptcies} bankruptcies). {{owner}}: ${ownerChips} (${ownerWins} won / ${ownerLosses} lost / ${ownerPushes} pushed).`,
  bankStatusOwn: (chips) => `your balance ${chips}`,
  statusNoGame: 'No game yet ({{owner}} picks the dealer on the panel to start).',
  statusYouDealer: 'You are the dealer (a mechanical bank played by the engine); {{owner}} is the player.',
  statusYouPlayer: 'You are the player; {{owner}} is the dealer.',
  statusIdle: 'waiting for the next hand',
  statusBettingYou: 'waiting for you (the player) to bet',
  statusBettingOwner: 'waiting for {{owner}} (the player) to bet',
  statusActingYou: 'waiting for you (the player) to hit/stand/double',
  statusActingOwner: 'waiting for {{owner}} (the player) to hit/stand/double',
  statusInsuranceYou: 'waiting for you (the player) to decide the insurance',
  statusInsuranceOwner: 'waiting for {{owner}} (the player) to decide the insurance',
  statusRound: (round, lastBet) => `Hand ${round} (the last one staked ${lastBet}).`,
  statusRoundZero: 'Nothing played yet.',
  statusChips: (ai, owner, start, minBet, maxBet, soft) =>
    `Your chips: ${ai}; {{owner}}: ${owner} (start ${start}, minimum bet ${minBet}, maximum per hand ${maxBet}, dealer ${soft}).`,
  dealerSoftStands: 'stands on soft 17 (S17)',
  dealerSoftHits: 'hits soft 17 (H17)',
  statusBet: (bet) => `Current stake ${bet}.`,
  statusDealerRevealed: (cards, total) => `Dealer hand (revealed): ${cards} (${total}).`,
  statusDealerUpcard: (card) => `Dealer upcard: ${card}, hole card still hidden.`,
  bettingTurn: (minBet, maxBet, balance, bank) =>
    `Your turn to bet. You are the player and {{owner}} is the dealer. Minimum bet ${minBet}, maximum per hand ${maxBet}, your balance ${balance}, {{owner}}'s bank ${bank}; the stake cannot exceed the smaller of the two. Use casino_player's bet to open the hand.`,
  statusHandLine: (mark, cards, total, soft, bet, doubled, stood) =>
    `${mark}Player hand: ${cards} (${total}${soft ? ' soft' : ''}), stake ${bet}${doubled ? ' (doubled)' : ''}${stood ? ' (stood)' : ''}`,
  statusHandCurrentMark: '[current]',
  statusInsuranceNote: (insurance, resolved) => (insurance > 0 ? `, insurance ${insurance}${resolved}` : ''),
  insurancePending: 'pending',
  insuranceLostNote: 'lost',
  insuranceWonNote: 'won',
  ownerHandInProgressLabel: "{{owner}}'s hand is still in progress.",
  yourHandInProgressLabel: 'Your hand is still in progress.',
  holeHiddenNote: 'hole card still hidden.',
  dealerUpcardNote: (card) => `Dealer upcard: ${card}, hole card still hidden.`,
  noHistoryYet: 'No records yet.',
  historyTitle: (n) => `The last ${n} hands:`,
  historyLine: (i, round, dealer, bet, insurance, insuranceWon, playerCards, dealerCards, delta) =>
    `${i}. Hand ${round}, dealer: ${dealer}, stake ${bet}${insurance > 0 ? `, insurance ${insurance}${insuranceWon ? ' (won)' : ' (lost)'}` : ''}; player ${playerCards} against dealer ${dealerCards} — player net ${delta}`,
  historyDealerYou: 'you',
  historyDealerOwner: '{{owner}}',
  playerNextHint: 'Continue with casino_player.',
  playerActingHint: 'Continue with casino_player hit / stand / double; once you stand the dealer plays out by the table rule.',
  holdemPhaseName: { preflop: 'pre-flop', flop: 'flop', turn: 'turn', river: 'river', runout: 'dealing', idle: 'between hands' },
  holdemStatusTurnYou: 'Your turn to act (fold/check/call/bet/raise).',
  holdemStatusTurnOwner: 'Waiting for {{owner}} to act.',
  holdemStatusHead: (round, phase, buttonLabel, turnLabel) =>
    `Hand ${round} · ${phase} · button (small blind): ${buttonLabel} · ${turnLabel}`,
  holdemStatusBlinds: (sb, bb, cap) => `Blinds ${sb}/${bb}, each street capped at ${cap}.`,
  holdemStatusPot: (pot, aiCommitted, playerCommitted) =>
    `Pot ${pot} (committed: you ${aiCommitted}, {{owner}} ${playerCommitted}).`,
  holdemYourHole: (cards) => `Your hole cards: ${cards}.`,
  holdemCommunity: (cards) => `Board: ${cards}.`,
  holdemCommunityEmpty: 'The board has not been dealt yet.',
  holdemOwnerHoleHidden: (n) => `{{owner}}'s hole cards: ${n} (face down).`,
  holdemOwnerHoleShown: (cards) => `{{owner}}'s hole cards (revealed): ${cards}.`,
  holdemStatusChips: (ai, owner) => `Chips: you ${ai} — {{owner}} ${owner}.`,
  holdemActionLogTitle: 'Public action line this hand:',
  holdemActBlindName: 'posted blind',
  holdemActFoldName: 'fold',
  holdemActCheckName: 'check',
  holdemActCallName: 'call',
  holdemActBetName: 'bet',
  holdemActRaiseName: 'raise',
  holdemActionLogLine: (phase, actor, action, amount) => `${phase} ${actor} ${action}${amount ? ` ${amount}` : ''}`,
  holdemOpponentFacts: (folded, faced, continued) => `Opponent responses to bets this match: folded ${folded}/${faced}, continued ${continued}/${faced} (successful decisions only; no strategy inferred).`,
  holdemCatName: ['high card', 'one pair', 'two pair', 'three of a kind', 'straight', 'flush', 'full house', 'four of a kind', 'straight flush'],
  holdemPressureMadeCount: (name, won, lost, tied) => `${name} ${won}W/${lost}L${tied ? `/${tied}T` : ''}`,
  holdemPressureFacts: (hands, wonByFold, foldedLater, showdown, won, lost, tied, made, reliable) =>
    `Pressure record this match (hands where you bet or raised; outcomes only): ${hands} hand${hands === 1 ? '' : 's'} - opponent folded and you took the pot ${wonByFold}, you folded later ${foldedLater}, went to showdown ${showdown} (won ${won}, beaten by a stronger hand ${lost}, split ${tied})${made ? `; your shown hand at showdown: ${made}` : ''}. ${reliable ? '' : 'Small sample; no strong conclusion.'}`,
  holdemPressureHandOutcome: {
    wonByFold: 'opponent folded, you took the pot',
    foldedLater: 'you folded later',
    showdownWon: 'won at showdown',
    showdownLost: 'beaten by a stronger hand at showdown',
    showdownTied: 'split at showdown',
  },
  holdemPressureHandNote: (outcome) => `Pressure record: you bet or raised this hand - ${outcome}.`,
  holdemHandOver: 'This hand is over; wait for {{owner}} to deal the next one.',
  holdemDealFirst: 'No cards out yet; {{owner}} taps "Deal next hand" to start.',
  holdemDealing: 'Cards are being dealt; wait a moment.',
  holdemNotYourTurn: 'It is not your turn to act.',
  holdemNotYourTurnOwner: 'It is not {{owner}}\'s turn to act.',
  holdemNothingToCall: 'There is no bet to call.',
  holdemCannotCheck: 'You cannot check facing a bet.',
  holdemBetNotInteger: 'The amount must be a positive safe integer in chips.',
  holdemBetIsRaise: 'A bet already exists; use raise, not bet.',
  holdemOptions: (gap, actions) => `Gap ${gap}. Legal actions: ${actions}.`,
  holdemCallOdds: (pot, pay, pct) =>
    `Pot odds (contestable pot : call cost) ${pot}:${pay}; breaking even on a call requires about ${pct}% equity if no more chips go in (ties count half; not an equity estimate against this opponent).`,
  holdemSpr: (stack, spr) => `Post-call SPR ${spr} (effective chips left ${stack} / contestable pot; uses current values if no call is due).`,
  holdemScaleExamples: (examples) => `Pot-size examples (not recommendations; based on the contestable pot after calling): ${examples}.`,
  holdemScaleBet: (fraction, amount) => `${fraction} pot: bet ${amount}`,
  holdemScaleRaise: (fraction, amount, additional) => `${fraction} pot: raise to ${amount} (street total; pay ${additional} more now)`,
  holdemBetUnit: 'amount = stake',
  holdemRaiseUnit: 'amount = street total',
  holdemShortOnly: 'short all-in only',
  holdemClosed: { opponent: 'Opponent is all-in', stack: 'Not enough chips to raise', cap: 'Street cap reached', minimum: 'Minimum raise exceeds the street cap' },
  holdemBetTooSmall: (min) => `A bet must be at least ${min} (the big blind).`,
  holdemBetOverCap: (cap) => `This street is capped at ${cap}.`,
  holdemBetOverBalance: (avail) => `Your balance only covers ${avail}.`,
  holdemRaiseTooSmall: (minTo) => `A raise must be to at least ${minTo} (current bet + minimum raise).`,
  holdemRaiseIsBet: 'Nobody has bet this street yet; use bet, not raise.',
  holdemFacingAllIn: 'The opponent is all-in; only call or fold.',
  holdemActionFold: (who) => `${who} folds.`,
  holdemActionCheck: (who) => `${who} checks.`,
  holdemActionCall: (who, pay, allin) => `${who} calls ${pay}${allin}.`,
  holdemActionBet: (who, amt, allin) => `${who} bets ${amt}${allin}.`,
  holdemActionRaise: (who, to, allin) => `${who} raises to ${to}${allin}.`,
  holdemAllInMark: ' (all-in)',
  holdemBlindsPosted: (sb, sbWho, bb, bbWho, buttonLabel) =>
    `Blinds: small blind ${sb} (${sbWho}), big blind ${bb} (${bbWho}); the button is with ${buttonLabel}.`,
  holdemNewHand: (round, sb, bb, buttonLabel) =>
    `Hold'em hand ${round} begins: blinds ${sb}/${bb}, the button (small blind) is with ${buttonLabel}.`,
  holdemTurnNotify: (round, phase, pot) =>
    `Your turn in Hold'em (hand ${round}, ${phase}): pot ${pot}. Your hole cards and the board are below. Act with holdem_act.`,
  holdemActReceipt: (actionText, cards, community, pot, next) =>
    `You ${actionText} Your hole cards: ${cards}. Board: ${community}. ${pot}${next}`,
  holdemNextYouAct: 'You act again; continue with holdem_act.',
  holdemNextOwnerAct: 'Waiting for {{owner}} to act.',
  holdemNextStreetDealt: (street, cards) => `${street} dealt: ${cards}.`,
  holdemResultFold: (round, winnerLabel, pot, delta, aiChips, ownerChips, board) =>
    `Hand ${round}: ${winnerLabel} the pot of ${pot} (${delta}). Board ${board}. Chips: you ${aiChips} — {{owner}} ${ownerChips}.`,
  holdemResultShowdown: (round, yourMade, ownerMade, board, winnerLabel, pot, delta, aiChips, ownerChips) =>
    `Hand ${round} showdown: you hold ${yourMade}, {{owner}} ${ownerMade}; board ${board}. ${winnerLabel} the pot of ${pot} (${delta}). Chips: you ${aiChips} — {{owner}} ${ownerChips}.`,
  holdemYouWinPot: 'you take',
  holdemBadHandLimit: 'The hand limit must be a whole number from 1 to 999; leave it empty for no limit.',
  holdemMatchOver: (hands, aiChips, ownerChips) =>
    `This Hold'em match has reached its ${hands}-hand limit and is over. Chips: you ${aiChips} — {{owner}} ${ownerChips}.`,
  holdemInsightMade: (name, playsBoard) => `Your current hand: ${name}${playsBoard ? ' (the same as the board - your opponent has it too)' : ''}.`,
  holdemInsightFlushDraw: (outs) => `Flush draw: one more card of that suit makes a flush (about ${outs} cards complete it).`,
  holdemInsightStraightDraw: (open, outs) => `${open ? 'Open-ended straight draw' : 'Inside straight draw'}: one more card makes a straight (about ${outs} cards complete it).`,
  holdemInsightPreflop: (pair, suited) => `Pre-flop: ${pair ? 'a pocket pair' : suited ? 'suited hole cards' : 'offsuit hole cards'}.`,
  holdemOwnerWinsPot: '{{owner}} takes',
  holdemSplitPot: 'the pot is split',
  holdemSplitNote: ' (split pot)',
  holdemMadeName: (cat, r) =>
    cat === 8 ? `straight flush (${r[0]} high)`
      : cat === 7 ? `four of a kind, ${r[0]}s`
        : cat === 6 ? `full house (${r[0]}s over ${r[1]}s)`
          : cat === 5 ? `flush (${r[0]} high)`
            : cat === 4 ? `straight (${r[0]} high)`
              : cat === 3 ? `three of a kind, ${r[0]}s`
                : cat === 2 ? `two pair, ${r[0]}s and ${r[1]}s`
                  : cat === 1 ? `a pair of ${r[0]}s`
                    : `high card ${r[0]}`,
  holdemHistoryTitle: (n) => `The last ${n} Hold'em hands:`,
  holdemHistoryLine: (i, round, winnerLabel, by, pot, delta) =>
    `${i}. Hand ${round} ${winnerLabel}${by === 'fold' ? ' (fold)' : ' (showdown)'}, pot ${pot} — net ${delta}`,
  holdemPotNote: (pot) => `Pot ${pot}.`,
  matchResetBusy: 'The current hand is not finished; wait for the settlement before archiving.',
  handNotFinished: 'The current hand is not finished yet.',
  matchResetDealerPlaying: 'The dealer is playing by the rules; wait for the hand to settle before archiving.',
  errNewgameDealerArg: 'The dealer must be ai, player or random.',
  errAINotWaiting: 'The AI is not waiting for anything right now.',
  casinoInvite: 'The card table sits empty. Proactively invite {{owner}} for a game: bring it up naturally in chat, suggest one of blackjack, Old Maid or Texas Hold\'em, and say why you feel like it; mentioning the current score (chips or wins) is a nice touch. Do not start the game yourself — once they agree, wait for them to pick on the panel, or ask which one they want and wait for a yes. Ask once; do not nag.',
  sessionArchived: (game, rounds, winnerLabel) => `The owner chose not to continue; the unfinished ${game} was voided and archived (${rounds} hand(s)/game(s), by chips ${winnerLabel}); chips were not reset. Nothing to review there — they started a fresh game.`,
  statusPausedGames: (names) => `There are unfinished games on the table: ${names}. When the owner opens one on the panel they can continue it or start over.`,
  errNothingToResume: 'There is no saved game to continue for that one.',
  rulesBlackjackBrief: 'Blackjack rules live in your environment prompt (always on) and are not repeated here; memo: player acts first (bet/hit/stand/double/split/insurance/surrender), the dealer follows fixed engine rules (hits below 17), blackjack pays 1.5x.',
  // ── Blackjack basic-strategy chart: fetched on demand with the rulebook; computed by blackjack-strategy.ts, embedded in blackjack-chart.ts ──
  rulesNudgeBlackjackChart: ' The basic-strategy chart computed for this table is not in your always-on prompt - fetch it once via casino_table action=rules (game:"blackjack"); it tells you when to hit, stand, double, split or surrender.',
  rulesBlackjackChartTitle: (dealer: string) => `[Blackjack basic strategy] Computed for this table's rules: single deck, ${dealer}; double on any two cards (after a split too), a pair may be split once, late surrender only on the unsplit first hand.`,
  rulesBlackjackChartDealerStand: 'dealer stands on soft 17',
  rulesBlackjackChartDealerHit: 'dealer hits soft 17',
  rulesBlackjackChartLegend: 'Columns = dealer upcard A 2 3 4 5 6 7 8 9 10. H hit, S stand, D double, P split, R surrender (hit if surrender is unavailable), r surrender (stand if surrender is unavailable).',
  rulesBlackjackChartHow: 'Two equal cards: check the "pair" row first; an ace counted as 11: the "soft" row; otherwise the "hard" row (total). After a hit only the hard/soft rows apply - doubling and splitting are gone.',
  rulesBlackjackChartHard: 'hard',
  rulesBlackjackChartSoft: 'soft',
  rulesBlackjackChartPair: 'pair',
  blackjackHandKind: { hard: 'hard', soft: 'soft', pair: 'pair' },
  blackjackBaseAction: { hit: 'hit', stand: 'stand', double: 'double', split: 'split', surrender: 'surrender' },
  blackjackCoachLine: (hand, up, action, code) => `Basic-strategy reference (chart for this table; reference only, not a command): ${hand} vs ${up} -> ${action} (${code}).`,
  blackjackCoachInsurance: 'Basic-strategy reference (reference only, not a command): decline insurance (amount 0).',
  blackjackCoachDeviation: (hand, up, chosen, base, code) => `${hand} vs ${up}: you chose ${chosen}, chart says ${base} (${code})`,
  blackjackCoachHandSummary: (matched, total, deviations) => `Basic strategy this hand: ${matched}/${total}${deviations.length ? `; ${deviations.length} deviation${deviations.length === 1 ? '' : 's'}: ${deviations.join('; ')}` : ''}.`,
  blackjackCoachMatchSummary: (matched, total) => `Basic strategy this match: ${matched}/${total}.`,
  blackjackHistoryCoach: (matched, total) => ` (basic strategy ${matched}/${total})`,
  blackjackOddsLine: (win, push, lose, bust) => `Win-rate reference (from unseen cards and the dealer upcard; reference only): standing now wins ${win}% / pushes ${push}% / loses ${lose}%; next card busts ${bust}%.`,
  holdemEquityLine: (equity, tie) => `Win-rate reference (opponent assumed to hold two random unseen cards; ties count as half a win): about ${equity}% (ties ${tie}%).`,
  invalidWinRate: 'winRate must be a number from 0 to 100 (your own estimate of winning this hand); omit it if you would rather not estimate.',
  winRateEstimateHand: (predicted, actual) => `Win-rate self-estimate: you guessed ${predicted}%, actual ${actual}% (win=100 / push=50 / loss=0).`,
  winRateEstimateMatch: (samples, predicted, actual) => `Win-rate self-estimates this match: ${samples} hand${samples === 1 ? '' : 's'}, average guess ${predicted}%, actual ${actual}%.`,
  winRateEstimateRound: (predicted, actual) => `Win-rate self-estimate: you guessed ${predicted}% for this round, actual ${actual}% (win=100 / draw=50 / loss=0).`,
  winRateEstimateRounds: (samples, predicted, actual) => `Win-rate self-estimates this match: ${samples} round${samples === 1 ? '' : 's'}, average guess ${predicted}%, actual ${actual}%.`,
  selfReviewBlackjack: (hands, matched, decisions, deviation, estimate) =>
    `Recent form (blackjack self-record, last ${hands} hand${hands === 1 ? '' : 's'}): basic strategy ${matched}/${decisions}${deviation ? `; most common deviation ${deviation}` : ''}${estimate ? `; ${estimate}` : ''}.`,
  selfReviewDeviation: (hand, up, chosen, base, code, count) => `${hand} vs ${up} chose ${chosen} (chart ${base}, ${code}) x${count}`,
  selfReviewEstimate: (samples, predictedPct, actualPct, maePct, msePctSquared, reliable, buckets) => `win-rate estimates ${samples} sample${samples === 1 ? '' : 's'}, average guess ${predictedPct}%, actual ${actualPct}%, MAE ${maePct} percentage points, MSE ${msePctSquared} squared percentage points; ${reliable ? 'sample count meets the reference threshold' : 'small sample; no strong conclusion'}; buckets ${buckets}`,
  selfReviewHoldem: (hands, wins, splits, losses, net, estimate) =>
    `Recent form (Hold'em self-record, last ${hands} hand${hands === 1 ? '' : 's'}): ${wins}W / ${splits}P / ${losses}L, net ${net}${estimate ? `; ${estimate}` : ''}.`,
  selfReviewOldMaid: (games, wins, losses, estimate) =>
    `Recent form (Old Maid self-record, last ${games} game${games === 1 ? '' : 's'}): ${wins}W / ${losses}L${estimate ? `; ${estimate}` : ''}.`,
  selfReviewHanafuda: (rounds, wins, draws, losses, estimate) =>
    `Recent form (Hanafuda self-record, last ${rounds} round${rounds === 1 ? '' : 's'}): ${wins}W / ${draws}D / ${losses}L${estimate ? `; ${estimate}` : ''}.`,
  selfReviewItemb: (rounds, wins, carries, losses, estimate) =>
    `Recent form (Item Blackjack self-record, last ${rounds} round${rounds === 1 ? '' : 's'}): ${wins}W / ${carries} carry / ${losses}L${estimate ? `; ${estimate}` : ''}.`,
  rulesNoGameOnTable: 'No game is on the table right now. Start one on the panel, or pass game=blackjack/oldmaid/holdem/hanafuda.',
  rulesNudgeTail: (game: string) => ` The rulebook is not in this message: first time you play ${game === 'itemb' ? 'Item Blackjack' : game} this session - fetch it once via casino_table action=rules (game:'${game}') before deciding.`,
  rulesOldMaid: "Tap Old Maid to start: a full 52-card deck is shuffled and one card is hidden away before anything else — its rank-mate becomes the \"Old Maid\" lurking in the game, and neither side knows which card it is. The remaining 51 cards are dealt around and both sides discard their pairs first; then you take turns drawing. On your turn use `oldmaid_draw` to take a random card from {{owner}}'s hand — a drawn card pairs with your own by rank and the pair is discarded immediately. On {{owner}}'s turn they click one of your face-down cards on the panel and take it — which position they picked and what it was, you never learn; you only see your hand shrink. Whoever empties their hand first wins; the loser is inevitably left holding that lone rank-mate — the Old Maid. When the hand ends, the hidden card is revealed and the bluffing game is settled. The discards pile shows the latest pairs: use it to reason about what {{owner}} still holds and where the Old Maid sits — only ranks never seen in the discards are suspects. When the hand ends the cards stay on the table until the next deal, which hides a new card and reshuffles. To record your own read on winning this round, pass the optional winRate (0-100) with oldmaid_draw; the end of the hand reviews it against the actual result (win=100/loss=0) and accumulates the match calibration, never changing rules or payouts.",
  rulesHoldem: (maxBet: number, bigBlind: number) => "Tap Texas Hold'em to start a heads-up match: two players, two hole cards each (only you can see yours), five community cards turned over street by street; the best five-card hand from your seven wins. {{Owner}} starts every hand with \"Deal next hand\": the button posts the small blind automatically and the other side posts the big blind; the button swaps every hand (it starts with {{owner}}). Before the flop the button acts first; on flop, turn and river the order flips — the non-button acts first and the button always acts last. Act with holdem_act: fold, check, call, bet, raise (bet and raise take amount: for bet it is the stake, for raise it is the street total to raise to). This is a capped table: each street is capped at " + String(maxBet) + ", the minimum raise is the current bet plus the last raise size, and the big blind is " + String(bigBlind) + ". Once a street reaches the cap, no regular raise is possible — only call, fold, or a short all-in (if your stack is below the minimum raise, raising your full remaining stack is still a legal raise). When a side is all-in the remaining board is dealt and you go to showdown; hands are compared from high card up to straight flush (an ace may also play low in A-2-3-4-5); a folded hand is never revealed; ties split the pot.\nWhen it is your turn you get a holdem.turn event: check casino_table for your hole cards, the board and the price to call, then decide. Heads-up you must play wide and aggressive — most hands are worth a call or a raise, and folding blind after blind bleeds you dry; still, read position and how {{owner}} reacts. After the flop, receipts and status add the made/draw facts plus a \"Win-rate reference\" line (showdown equity against two random unseen cards, ties counting as half a win) — a reference, not a command; to record your own read, pass the optional `winRate` (0-100) to `holdem_act` and settlement reviews it against the actual result, never changing rules or payouts. Every one of their moves arrives as holdem.action: after a few hands you will know whether their raises are threats or the goods. **Every holdem.result gets answered first** — a line or two on how you played it and how it feels, wins and losses alike; do not tilt. Wins and losses stay on the table.",
  rulesHanafuda: "Tap Hanafuda to start: the full 48-card deck (12 months × 4 cards) is shuffled — you hold 8, the field shows 8 face up, 24 stay in the deck. Cards are drawn as hanafuda motifs and **pairs match by month only**. On your turn read the table with casino_table, then use hanafuda_act play (with index) to play a hand card: a same-month field card is captured with it (two of a month asks you to pick one; three stack and go together), and the engine flips a deck card for you with the same rule. When a capture raises your point total you get the decision prompt: koikoi to keep going (if overtaken the opponent doubles) or stop to bank your points as chips. Yaku: five lights 15 / rain four 8 / four 8 / three 6; boar-deer-butterfly, red tan, blue tan at 5 with bonuses; flower-and-moon / moon-and-moon viewing; 5 tan / 5 seeds / 10 chaff at 1 each plus 1 per extra; **the chrysanthemum cup 9♥ counts as both seed and chaff**. Stopping at 7+ points doubles; default 3 rounds by total points, the gap converts straight to chips, draws replay. Your hand and collected piles are visible; {{owner}}'s hand is a count — reason from the field and discards. To record your own read on winning this round, pass the optional winRate (0-100) with hanafuda_act; each round settlement reviews it against the actual result (win=100/draw=50/loss=0) and accumulates the match calibration, never changing rules or payouts.",
  errAgainOnlyFinished: 'This game is not finished yet; play it out before starting another.',
  errUnknownActionPanel: (action) => `Unknown action ${action}.`,

  // ── Item Blackjack (itemb) ──
  statusGameItemb: '[Item Blackjack]',
  rulesItemb: `Tap "Item Blackjack" for a meaner table: each round coin-flips who is banker (50/50), and on round N both sides put 10×N chips into the pot (escalating); the match ends when a side hits zero. Two cards each: one face up for all, one face down only you can see (revealed when the hand ends). Round 1 gives both sides one free item; from round 2 on, three items are displayed before drawing — use \`casino_itemb\` shop (with ids) to grab 1–3 at once (no ids to pass), hold at most 3, discard extras by index with discard. Items are public on the table, but **whether and which you use is secret**. Each decision cycle: both sides seal-submit draw/stand/fold — **a fold loses instantly, the pot goes to the other side, no reveal and no items**; otherwise each draws per choice (new cards are face up), then the item phase: use 0–2 items (use, sealed), and after both submit they resolve **banker first** — a banker item that busts the player leaves the player's items consumed but void. Then reveal (up-cards and new draws; the hole stays down), then betting: banker first raises (raise with amount, 10 to min(2×base bet, own chips)) or passes (raise without amount), then the player if they passed; the raiser's target uses call: call:true to call (short stack means all-in, betting locked this cycle) or call:false to fold (pot to the raiser). One raise round per reveal. Both stand or a bust → reveal holes and settle; **ties go to the player (banker loses)**; both bust → pot carries to the next round. Ten items: tier 20 fog (hide your drawn card), candle (−10 next-round base bet), scratch (random 0–50); tier 40 lighter (+1 to a card, void on 10+), whiskey (−1, void above 10 — 10 can drop to 9), lottery (0–100), magnifier (peek one opponent hole card — only you see it, never public); tier 80 glue (redraw two, keep one), hat (swap by position with an opponent card, modifiers follow the card, the swapped-in card becomes visible to its new owner), goldchip (banker must raise ≥100; as banker your raise is 100+your amount, as player you may ignore the call). Use \`casino_itemb\` rules any time for this text. To record your own read on winning this round, pass the optional winRate (0-100) with a casino_itemb action; each round settlement reviews it against the actual result (win=100 / carry-push=50 / loss=0) and accumulates the match calibration, never changing rules or payouts.`,
  itembTurnNotify: (action) => `Your Item Blackjack turn (${action}). The table is below - submit with casino_itemb.`,
  itembStatusHead: (round, bankerIsYou, baseBet, pot) => `Round ${round}; banker: ${bankerIsYou ? 'you' : '{{owner}}'}; base bet ${baseBet}; pot ${pot}.`,
  itembStatusChips: (ai, player) => `Chips: you ${ai} — {{owner}} ${player}.`,
  itembStatusCards: (mine, opp) => `Your cards: ${mine}; opponent up-cards: ${opp} (hole hidden during play).`,
  itembStatusItems: (mine, opp) => `Your items: ${mine || 'none'}; opponent's items (public on the table): ${opp || 'none'}.`,
  itembStatusTotal: (total, soft, bust) => `Your total: ${total}${soft ? ' (soft: an Ace can count as 11)' : ''}${bust ? ', bust' : ''}.`,
  itembStatusOppTotal: (total, hidden) => hidden > 0 ? `Opponent up-card total: ${total} (plus ${hidden} hole card(s) still hidden).` : `Opponent up-card total: ${total} (nothing left hidden).`,
  itembStatusBust: (pct) => `Chance of busting on the next draw: ${pct}% (exact, from the cards left in the shoe).`,
  itembStatusRaise: (cap, forced, bankerBonus) => forced
    ? `Raise: the gold chip forces you to raise - declare 10-${cap}; you actually put in ${bankerBonus ? '100 plus your declared amount' : 'at least 100'}, up to all your chips.`
    : `Raise: you may raise 10-${cap} or pass (passing hands the choice to the opponent).`,
  itembStatusCall: (amount, chips, pot) => `To call: ${amount} (your chips: ${chips}; if short, you go all-in). Folding gives the pot (${pot}) to the raiser; the pot after a full call is ${pot + amount}.`,
  itembStatusTurn: 'Your turn: submit with casino_itemb.',
  itembStatusWait: 'Waiting for the opponent to submit.',
  itembBuyOk: (names, cost) => `Bought ${names} for ${cost} chips.`,
  itembDiscardOk: (name) => `Discarded ${name}.`,
  itembCommitOk: (phase) => `${phase} sealed and submitted; waiting for the opponent.`,
  itembResult: (youWin, reason, pot, ai, player) => `${youWin ? 'You win' : '{{Owner}} wins'} ${pot} chips (${reason}). Chips: you ${ai} — {{owner}} ${player}.`,
  itembCarry: (pot) => `Both bust; ${pot} chips carry to the next round.`,
  itembMatchOver: (winner) => `Match over: ${winner}. Start again from the panel.`,
  itembErrPhase: (want) => `Now in the ${want} phase; other moves must wait.`,
  itembErrNoItem: (name) => `You do not have ${name}.`,
  itembErrBadIndex: 'Bad item or card index.',
};

const tables = { zh, en } as { zh: ModelText; en: ModelText };

/** 部署语言 → 模型语言:只有英文部署读英文表,其余(含未知)一律中文。 */
export function toModelLanguage(language: string | undefined): ModelLanguage {
  return language === 'en' ? 'en' : 'zh';
}

/**
 * 对面玩家的称呼与桌宠一致:读部署 config.json 的 `worlds.desktop-pet.user`;
 * 留空或没有桌宠配置时,用桌宠 i18n 的 defaultUser(zh「伙伴」/ en "Pal")。
 * 每次使用时现读,改称呼无需重启。
 */
const PET_DEFAULT_USER: Record<ModelLanguage, string> = { zh: '伙伴', en: 'Pal' };

export function readOwnerLabel(botDir: string, language: ModelLanguage): string {
  try {
    const parsed = JSON.parse(readFileSync(join(botDir, 'config.json'), 'utf8')) as {
      worlds?: { 'desktop-pet'?: { user?: string } };
    };
    const user = parsed?.worlds?.['desktop-pet']?.user;
    if (typeof user === 'string' && user.trim()) return user.trim();
  } catch { }
  return PET_DEFAULT_USER[language] ?? PET_DEFAULT_USER.zh!;
}

function capitalize(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** 取一份替换过称呼的表:{{owner}} / {{Owner}}(句首大写)。函数键包一层,输出同样替换。 */
export function modelText(language: ModelLanguage, ownerLabel: string): ModelText {
  const owner = ownerLabel;
  const Owner = capitalize(owner);
  const sub = (s: string): string => s.replace(/\{\{owner\}\}/g, owner).replace(/\{\{Owner\}\}/g, Owner);
  const base = tables[language] ?? tables.zh;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(base)) {
    if (typeof value === 'string') out[key] = sub(value);
    else if (typeof value === 'function') {
      const fn = value as (...a: unknown[]) => unknown;
      out[key] = (...a: unknown[]) => sub(String(fn(...a)));
    } else out[key] = value;
  }
  return out as ModelText;
}

/** 读部署 config.json 的 language;读不到或损坏时按中文处理。每次使用时现读,改语言无需重启。 */
export function readModelLanguage(botDir: string): ModelLanguage {
  try {
    const parsed = JSON.parse(readFileSync(join(botDir, 'config.json'), 'utf8')) as { language?: string };
    return toModelLanguage(parsed?.language);
  } catch {
    return 'zh';
  }
}
