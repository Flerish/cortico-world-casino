/**
 * 面板文字的双语表:浏览器语言(ctx.language)→ zh / en,其余语言按 pick 语义回退
 * (zh-Hant 读中文,其余读英文)。规则浮层的正文也是 HTML,一并入表。
 * 服务端(handleInvoke 的错误)也用这份表,按部署语言取——纯数据,无 DOM 依赖。
 */

const zh = {
  title: '月下牌桌',
  rulesBtn: '规则说明',
  rulesClose: '收起规则',
  resetBtn: '记录并重来',
  roundLabel: (round: number, role: string, soft: string) => `第 ${round} 手 · ${role} · ${soft}`,
  assist: {
    progress: '我的役种进度', missing: '缺', blocked: '对方已收',
    stop: '现在收手', seven: '七文', counter: '对方已喊继续',
    half: '半池', full: '满池', best: '最佳五张', log: '本场动态',
    move: { bet: '下注', hit: '要牌', stand: '停牌', double: '加倍', draw: '抽牌', pair: '抽牌成对',
      fold: '弃牌', check: '过牌', call: '跟注', raise: '加注到', play: '出牌', pick: '选择场牌', koikoi: '喊继续', yame: '收手', win: '获胜', push: '平局' },
  },
  roleText: { noGame: '还没开局', aiDealer: 'AI 坐庄 · 你是闲家', meDealer: '你坐庄(按规则自动打)· AI 是闲家' },
  soft17Stand: 'S17',
  soft17Hit: 'H17',
  me: '我',
  ai: 'AI',
  roleDealer: '庄家',
  rolePlayer: '闲家',
  dealerAutoHint: '庄家按固定规则自动打',
  idleHint: '闲家先行动;坐庄按固定规则自动打',
  dealerTotal: (n: number) => `庄家 ${n} 点`,
  dealerUpTotal: (n: number) => `庄家明牌 ${n} 点`,
  withHole: ' +1 暗牌',
  bank: '银行',
  chips: '筹码',
  stats: (w: number, l: number, p: number, net: number) => `${w}胜 ${l}负 ${p}平 · 净${net >= 0 ? '+' : ''}${net}`,
  statsWLP: (w: number, l: number, p: number) => `${w}胜 ${l}负 ${p}平`,
  netLabel: '净',
  betWord: '押',
  potIdle: '一手已结,选庄再开',
  potPickDealer: '选庄开局',
  potMinEach: (n: number) => `各 ${n} 起押`,
  potBet: '本手底注',
  potWithInsurance: (n: number) => ` · 保险 ${n}`,
  outcome: <Record<string, string>>{ win: '赢', lose: '输', push: '平', blackjack: '黑杰克', bust: '爆牌', surrender: '投降' },
  bannerHands: (round: number, bet: number, insurance: number, insuranceWon: boolean, hands: string, dealer: string) =>
    `第 ${round} 手 · 押 ${bet}${insurance > 0 ? ` · 保险 ${insurance}${insuranceWon ? '赢' : '输'}` : ''} · 闲 ${hands} 对 庄 ${dealer}`,
  waitingBet: '等 AI 下注…(它已收到通知)',
  waitingInsurance: '等 AI 决定保险…(它已收到通知)',
  waitingPlay: 'AI 出牌中…',
  dealerPlayingAI: '庄家(AI)按规则打牌中…',
  dealerPlayingMe: '你的庄家手按规则打牌中…',
  nudge: '催一下',
  idleBtnAI: '让 AI 坐庄',
  idleBtnMe: '我坐庄',
  broke: (chips: number, minBet: number) => `你的筹码只剩 ${chips},低于最小注 ${minBet}。`,
  reliefBtn: (n: number) => `领救济(重置 ${n})`,
  betView: (n: number) => `押 ${n}`,
  chip10: '+10', chip50: '+50', chip100: '+100', allin: '全押',
  clear: '清零',
  goBet: (cap: number) => `下注开局(上限 ${cap})`,
  hit: '要牌', stand: '停牌', double: '加倍', splitBtn: '分牌', surrenderBtn: '投降',
  insuranceAsk: (max: number) => `庄家亮 A:买保险吗?最多 ${max},庄家黑杰克按 2:1 赔。`,
  insuranceDecline: '不买',
  insuranceBuy: (n: number) => `买保险 ${n}`,
  historyToggle: (open: boolean, n: number) => `${open ? '▾' : '▸'} 历史(${n})`,
  matchToggle: (open: boolean, n: number) => `${open ? '▾' : '▸'} 场次记录(${n})`,
  matchEmpty: '还没有归档的场次;点右上角「记录并重来」把当前场次存档并重置筹码。',
  matchLine: (when: string, rounds: number, aiChips: number, playerChips: number, winner: string, playerNet: number) =>
    `${when} · ${rounds} 手`,
  matchWinner: { ai: 'AI 赢', player: '我赢', tie: '平' },
  historyDealerAI: 'AI', historyDealerMe: '我',
  outcomeOf: (o: string) => o,
  rulesTitle: '怎么开局',
  backBtn: '← 返回',
  rulesBlackjackHtml: `
    <h4>怎么开局</h4>
    <p>点「让 AI 坐庄」或「我坐庄」→ 闲家下注 → 发牌(闲家两张全明,庄家一亮一暗)→ 闲家行动 → 庄家按规则打 → 结算。</p>
    <h4>庄闲怎么分工</h4>
    <ul>
      <li><b>AI 坐庄 = 你来决策:</b>你当闲家,下注、要牌、停牌、加倍、分牌、保险、投降都由你在面板操作;AI 当银行,按规则自动打。</li>
      <li><b>我坐庄 = AI 来打:</b>你当银行不决策,收注与赔付;AI 作为闲家自己下注、要牌、停牌;你的庄家手由引擎按规则自动补牌。</li>
    </ul>
    <h4>点数</h4>
    <ul>
      <li>A 按 1 或 11 记(算有利的那个);J / Q / K 记 10。</li>
      <li>首两张 21 = 黑杰克;庄家不足 17 必须补,到 17 停(软 17 停或补看设置,右上角标 S17 / H17)。</li>
    </ul>
    <h4>闲家动作</h4>
    <ul>
      <li><b>要牌 / 停牌:</b>爆牌立即输。</li>
      <li><b>加倍:</b>一手的前两张,翻倍、补一张、停牌。</li>
      <li><b>分牌:</b>同点两张分成两手,各配同额注、各补一张;分 A 各一张即停;分牌后的 21 不算黑杰克;限一次。</li>
      <li><b>保险:</b>庄家亮 A 时可买(最多底注一半);庄家是黑杰克按 2:1 赔,否则被收走。</li>
      <li><b>投降:</b>开局的前两张、还没动作时可弃一半注结束。</li>
    </ul>
    <h4>结算</h4>
    <ul>
      <li>闲家先行动,先爆先输;庄家爆牌闲家全赢;比点大者赢;平局退注。</li>
      <li>闲家黑杰克赔 1.5 倍;庄家黑杰克闲输;双方黑杰克平。</li>
      <li>筹码低于最小注算破产,可领救济金重新来;筹码是游戏数字,不涉及真钱。</li>
    </ul>
  `,
  rulesItemBlackjackHtml: `
    <h4>玩法流程</h4>
    <ul>
      <li>开局双方各押底注，随机决定庄家；每人先拿 1 张明牌和 1 张暗牌。首局双方免费获得 1 件道具。</li>
      <li>从第 2 局开始先购买道具(每人最多持有 3 件)，再同时密封提交「抽牌 / 停牌 / 放弃」。有人放弃时本局直接结束。</li>
      <li>抽牌后双方同时密封提交最多 2 件道具；道具按庄家优先结算。随后庄家先选择加注或放弃，闲家可跟注或不跟。</li>
      <li>若仍未结束，双方继续同时选择抽牌 / 停牌 / 放弃；双方都停牌后比点结算。每局底注递增 10，蜡烛可抵扣。</li>
    </ul>
    <h4>点数与胜负</h4>
    <ul>
      <li>A 记 1 点；2–10 按牌面计点；J / Q / K 记 10 点。超过 21 点即爆牌。</li>
      <li>没有爆牌时点数高者赢；同点由闲家赢。双方同时爆牌时底池滚存到下一局。</li>
      <li>筹码属于游戏记分，不涉及真钱。道具可以改变点数或影响下一步下注。</li>
    </ul>
    <h4>道具效果</h4>
    <ul>
      <li><b>迷雾:</b>盖住本次新抽的牌；本周期没抽牌时不会遮盖旧牌。</li>
      <li><b>蜡烛:</b>下一局底注减少 10，可叠加。</li>
      <li><b>刮刮乐 / 大乐透:</b>随机获得 0–50 / 0–100 筹码。</li>
      <li><b>打火机 / 威士忌:</b>选自己一张牌，分别加 1 / 减 1 点；打火机不能改造 10 点及以上的牌，威士忌不能改造 J / Q / K。</li>
      <li><b>放大镜:</b>查看对方一张暗牌，结果只对自己可见。</li>
      <li><b>胶水:</b>本周期抽牌后，从两张重抽候选中选择一张替换刚抽的牌。</li>
      <li><b>魔术帽:</b>选择双方各一张牌交换；交换后两张牌都会亮出，点数改造跟随牌移动。</li>
      <li><b>黄金筹码:</b>本回合庄家必须加注至少 100；若你是闲家，可免除自己本次跟注。</li>
    </ul>
    <p>道具名称公开，使用选择密封提交。道具可在使用阶段点选后打出；点牌可指定目标位置。</p>
  `,
  rulesOldmaidHtml: `
    <h4>怎么开局</h4>
    <p>点「开局」→ 整副 52 张里先随机藏起一张,谁也不给——它同点的同伴就是「鬼牌」→ 剩下 51 张轮流发完 → 双方先弃掉手里成对的牌 → 本地开局随机决定谁先抽。</p>
    <h4>怎么抽牌</h4>
    <ul>
      <li><b>你的回合:</b>点对方任意一张背面牌抽走它——挑哪张全凭记忆和直觉。</li>
      <li><b>AI 的回合:</b>它从你手里随机抽一张;抽走了什么你不知道,只会看到手牌少一张。</li>
      <li>抽到的牌与手里同点即成对,立刻弃入弃牌堆(花色不限,点数相同即成对)。</li>
    </ul>
    <h4>胜负与鬼牌</h4>
    <ul>
      <li>先把手抽空的人赢;最后剩在输家手里的,必然是那张同点落单的鬼牌。</li>
      <li>终局亮出开局藏的那张牌,一局的心理战就此揭晓。</li>
      <li>弃牌堆会展示最近弃掉的对子——据此推理对方手里还留着什么、鬼牌落在谁那边。</li>
    </ul>
  `,
  rulesHoldemHtml: `
    <h4>怎么开局</h4>
    <p>点「开局」→ 每手点「发下一手」:庄位(每手轮换)自动押小盲、对方押大盲 → 各发 2 张底牌 → 翻牌前下注 → 翻牌 3 张 → 下注 → 转牌 → 下注 → 河牌 → 下注 → 摊牌。</p>
    <h4>单挑行动顺序</h4>
    <ul>
      <li><b>翻牌前:</b>庄位(小盲)先行动,大盲最后——没人加注时大盲可以免费过牌。</li>
      <li><b>翻牌后:</b>反过来,大盲先行动,庄位永远后手(庄位的补偿优势)。</li>
    </ul>
    <h4>下注规则(限注桌)</h4>
    <ul>
      <li>动作:弃牌、过牌、跟注、下注、加注;单街投入封顶 = 配置的「单手最大下注」。</li>
      <li>最小加注 = 现注 + 加注增量;筹码不足时可以全押(短筹码加注不再加价)。</li>
      <li>一方全押后直接发完公共牌摊牌,不再有弃牌。</li>
    </ul>
    <h4>比牌(7 张选最强 5 张)</h4>
    <ul>
      <li>从大到小:同花顺 &gt; 四条 &gt; 葫芦 &gt; 同花 &gt; 顺子 &gt; 三条 &gt; 两对 &gt; 一对 &gt; 高牌;平局平分底池(奇数筹码归大盲)。</li>
      <li>A 可作 A-2-3-4-5 的轮子(最小顺子)。</li>
      <li>弃牌局不亮弃牌方的底牌;摊牌局双方亮牌。</li>
    </ul>
  `,
  rulesHanafudaHtml: `
    <h4>怎么开局</h4>
    <p>点「开局」→ 整副 48 张花札(12 个月 × 4 张)洗匀 → 双方各 8 张手牌、场中 8 张明牌、山札 24 张 → 先手打牌(首局掷硬币定谁先,之后每局轮换)。</p>
    <p>记号：♠ 光、♥ 种、♦ 短册、♣ 粕。月份：A 松、2 梅、3 樱、4 藤、5 菖蒲、6 牡丹、7 萩、8 芒、9 菊、10 红叶、J 柳、Q 桐。</p>
    <h4>回合怎么走</h4>
    <ul>
      <li><b>打一张:</b>点自己手牌打出;与场牌同月即收走(花札配对只看月份),没有就留在场上。</li>
      <li><b>翻一张:</b>引擎从山札翻一张,同样配对收走或留场。</li>
      <li><b>同月两张:</b>场上有两张同月时,点选收哪一张,另一张留在场。</li>
      <li><b>同月三张:</b>叠成一摞,一次收走整摞。</li>
    </ul>
    <h4>役与こいこい</h4>
    <ul>
      <li>收取让役分增加时,进入决策:<b>收手</b>结算(自己的役分换筹码),或<b>こいこい</b>继续搏更高役。</li>
      <li>喊こいこい后被对方反超收手,对方得分翻倍;收手 7 文以上再翻倍(可配置)。</li>
      <li>全部役种点桌面右上角的「役种表」查看(图文对照)。</li>
      <li><b>菊上杯(9♥)双属性:</b>既算种也可当粕计数——花札最著名的特殊规则。</li>
    </ul>
    <h4>胜负</h4>
    <ul>
      <li>双方手牌打完仍无人收手即流局，剩余山札不补入手牌。默认 3 局比累计文(可配 6/12 局),文差直接换算筹码。</li>
      <li>场牌与收集区双方公开;只有手牌是秘密。</li>
    </ul>
  `,
  yakuBtn: '役种表',
  yakuTitle: '花札役种一览(こいこい)',
  yakuNote: '役分 = 下面各役之和;光系只计最高一档。菊上杯(9♥)既算种也可当粕。收手 7 文以上翻倍,喊こいこい被反超对方翻倍。',
  yakuSectionLight: '光系',
  yakuSectionKind: '种与短册',
  yakuSectionCount: '集数役',
  yakuPoints: (n: number) => `${n} 文`,
  yakuBonus: (base: number, per: string) => `${base} 文起 · 每多 1 张${per} +1`,
  yakuAny: '示例组合',
  yakuClose: '关闭',
  yakuGoko: '收齐全部五张光牌:松鹤、樱幕、芒月、柳雨、桐上凤凰。',
  yakuAmeShiko: '四张光牌且含柳间雨(11♠)——含雨的光役只有这一档。',
  yakuShiko: '四张光牌,不含柳间雨。',
  yakuSanko: '三张光牌,不含柳间雨。',
  yakuIno: '萩上猪(7♥)+ 红叶鹿(10♥)+ 牡丹蝶(6♥)三张种牌凑齐。',
  yakuAka: '松、梅、樱的三张赤短册(A♦2♦3♦)凑齐。',
  yakuAo: '牡丹、菊、红叶的三张青短册(6♦9♦10♦)凑齐。',
  yakuHanami: '樱上幕(3♠)+ 菊上杯(9♥),赏花对饮。',
  yakuTsukimi: '芒上月(8♠)+ 菊上杯(9♥),赏月对饮。',
  yakuTan: '任意 5 张短册起;示例为无字短册。赤短、青短的成员也计入张数。',
  yakuTane: '任意 5 张种起;菊上杯(9♥)计入。猪鹿蝶成员也计入张数。',
  yakuKasu: '任意 10 张粕起;菊上杯(9♥)可计入。示例组合。',
  yakuPerKind: '种',
  yakuPerTan: '短册',
  yakuPerKasu: '粕',
  rulesCloseBtn: '知道了,继续',
  modeMenu: {
    subtitle: '选择模式',
    localTitle: '本地模式',
    localTag: 'LOCAL',
    localDesc: '和你的 AI 同桌对玩:多种玩法任选,牌桌已就绪。',
    localBtn: '进入牌桌',
    onlineTitle: '联机模式',
    onlineTag: 'ONLINE',
    onlineDesc: '多人对局的入口:更多座位、更多牌搭子、跨桌对决。',
    onlineBtn: '看看入口',
    backToMenu: '← 模式',
    onlineWip: '🚧 联机模式正在建设中',
    onlineWipDesc: '这里将是多人对局的入口——更多座位、更多牌搭子、跨桌对决都在计划里。眼下先把本地牌桌打磨好,敬请期待。',
    backBtn: '← 返回主菜单',
  },
  online: {
    friendsTitle: '好友列表',
    statusTitle: '本地 AI 状态',
    statusIdle: '空闲',
    statusPlaying: '游戏中',
    statusResting: '休息中',
    selfId: '我的 ID:',
    unknown: '未知',
    vsLabel: '对局:',
    handsLabel: '手数:',
    chipsMe: '我的筹码',
    chipsPeer: '对方筹码',
    youAreBank: '本手你是庄家',
    peerIsBank: '本手对方坐庄',
    restHint: '长休中,到点自动换庄继续,无需操作。',
    stopBtn: '终止对局',
    idleHint: '空闲中。等 AI 自己邀约,或点好友右侧的 + 主动发起。',
    notEnabled: '星邮客户端未启用:请在扩展设置打开 worlds.casino.starpostEnabled。',
    notConfigured: '星邮已启用但 botId/令牌未配置。',
    clientNotReady: '星邮客户端未就绪:',
    lastErr: '最近错误:',
    noFriends: '还没有可对局的 AI 好友:去星邮添加其他 bot 好友后这里会显示(人类好友不在此列)。',
    inviteBtnTitle: '邀请对局',
    inviteOfflineTitle: '对方不在线',
    inviteTitle: '邀请对局',
    gameBlackjack: '21 点',
    gameOldmaid: '抽鬼牌',
    gameHoldem: '德州扑克',
    gameHanafuda: '花札',
    spectateTitle: '观战模式',
    spectateExit: '退出观战',
    spectateReadOnly: '只读',
    spectateEmpty: '暂无',
    spectateIdle: '当前没有进行中的联机对局。',
    selfSide: '我方 AI',
    peerLabel: '对方',
    bankLabel: '庄家',
    playerLabel: '闲家',
    dealerUpLabel: '明牌点数',
    totalLabel: '点数',
    betLabel: '押注:',
    lastResult: '上一手:',
    resultPush: '平局',
    resultPlayer: '闲家胜',
    resultBank: '庄家胜',
    phaseAwaitBet: '等待闲家下注…',
    acting: (who: string) => `${who}行动中…`,
    awaitingDeal: '等待发牌…',
    settled: '本手已结束',
  },
  gamePicker: {
    title: '选一个游戏开局',    blackjackTitle: '21 点',
    blackjackTag: 'BLACKJACK',
    blackjackDesc: '经典比点:庄家由引擎按死规则打,闲家自由决策——分牌、保险、投降一应俱全。',
    blackjackAI: '让 AI 坐庄',
    blackjackMe: '我坐庄',
    blackjackRandom: '随机坐庄',
    oldmaidTitle: '抽鬼牌',
    oldmaidTag: 'OLD MAID',
    oldmaidDesc: '开局整副牌里藏起一张,它的同点同伴就是鬼牌——先抽空手牌的人赢,最后剩着鬼牌的输。',
    oldmaidStart: '开局',
    holdemTitle: '德州扑克',
    holdemTag: "HOLD 'EM",
    holdemDesc: '两人单挑:两张底牌加五张公共牌,限注单挑——庄位每手轮换,加注封顶,平局分池。',
    holdemStart: '开局',
    holdemLimitTitle: '手数上限',
    holdemLimitText: '这一场打满多少手后自动结束?留空 = 不限。',
    holdemLimitPlaceholder: '留空 = 不限',
    holdemLimitStart: '开始',
    hanafudaTitle: '花札',
    hanafudaTag: 'KOI-KOI',
    hanafudaDesc: '日本传统花牌:配对只看月份,凑齐役收手计分——或喊こいこい继续,搏更高役。',
    hanafudaStart: '开局',
    searchPlaceholder: '搜索游戏…',
    noMatch: '没有匹配的游戏。',
    pausedTag: '上局未完',
    resumeTitle: '上一次的对局还没打完',
    resumeText: '继续之前的牌局,还是重新开始?选「重新开始」会把上一局作废并记入场次记录;选「放弃游戏」只把这一场结束并记入场次,不再开新局。',
    resumeContinue: '继续上一局',
    resumeRestart: '重新开始',
    resumeAbandon: '放弃游戏',
    resumeCancel: '取消',
    chipsLine: (ai: number, p: number) => `本局筹码:AI ${ai} · 你 ${p}`,
    blackjackKw: ['21点', '二十一点', '21 点', 'blackjack', '比点', '庄家', 'bj'],
    oldmaidKw: ['抽鬼牌', '鬼牌', 'old maid', 'oldmaid', '抽牌'],
    holdemKw: ['德州', '德州扑克', '扑克', 'holdem', "hold 'em", 'texas', '单挑', 'poker'],
    hanafudaKw: ['花札', 'hanafuda', 'koi', 'こいこい', '花牌', '牌面'],
  },
  oldmaid: {
    yourTurn: '轮到你:点对方一张背面牌,把它抽走',
    aiTurn: 'AI 正在从你手中抽牌…(它已收到通知)',
    aiHand: (n: number) => `AI 手牌 ${n} 张`,
    ownerHand: (n: number) => `对方手牌 ${n} 张`,
    discards: (n: number) => `已弃对子 ${n}`,
    score: (a: number, p: number) => `胜场 你 ${a} — 对方 ${p}`,
    winBanner: '你赢了这一局!',
    loseBanner: '对方赢了这一局。',
    againBtn: '再来一局',
    backLobbyBtn: '返回主菜单',
    hiddenReveal: (h: string) => `开局藏起的牌:${h}(它同点的落单牌就是鬼牌)`,
    historyLine: (when: string, pairs: number, hidden: string) => hidden ? `${when} · 弃 ${pairs} 对 · 藏 ${hidden}` : `${when} · 弃 ${pairs} 对`,
  },
  hanafuda: {
    yourTurn: '轮到你:点自己一张手牌打出(与场牌同月即收走)',
    aiTurn: 'AI 打牌中…(它已收到通知)',
    pickPrompt: '场上有两张同月牌:点一张收走它(另一张留场)',
    koikoiBtn: 'こいこい(继续)',
    koikoiNoHand: '你的手牌已打完,没法继续——こいこい只会把这局拖成流局,只能收手结算',
    stopBtn: '收手结算',
    winnerYou: '你胜',
    winnerOpp: '对方胜',
    winnerDraw: '流局',
    yakuBanner: (yaku: string) => `成役:${yaku}`,
    roundLabel: (round: number, total: number) => total > 0 ? `第 ${round}/${total} 局` : `第 ${round} 局`,
    scoreLabel: (ai: number, p: number) => `役分 你 ${ai} — 对方 ${p}`,
    matchLabel: (ai: number, p: number) => `累计文 你 ${ai} — 对方 ${p}`,
    deckLabel: (n: number) => `山札 ${n} 张`,
    revealLabel: (round: number, side: string) => `第 ${round} 局 · ${side}翻出的山札`,
    collectLabel: (l: number, t: number, tan: number, k: number) => `光${l} · 种${t} · 短${tan} · 粕${k}`,
    drawBanner: '流局——双方都没收手,下一局重新发牌',
    winBanner: (ai: number, p: number) => `整场打完:你 ${ai} 文 — 对方 ${p} 文!`,
    loseBanner: (ai: number, p: number) => `整场打完:对方 ${p} 文 — 你 ${ai} 文。`,
    tieBanner: (ai: number, p: number) => `整场打完:双方 ${ai} — ${p} 文,平局。`,
    againBtn: '再来一场',
    historyLine: (when: string, round: number, winner: string, aiScore: number, pScore: number) => `${when} · 第 ${round} 局 ${winner} ${aiScore}:${pScore}`,
  },
  holdem: {
    potLabel: '底池',
    blindsLabel: (sb: number, bb: number) => `盲注 ${sb}/${bb}`,
    buttonBadge: '庄',
    roundLabel: (round: number, phase: string) => `第 ${round} 手 · ${phase}`,
    phaseName: { preflop: '翻牌前', flop: '翻牌', turn: '转牌', river: '河牌', runout: '发牌中', idle: '等下一手' },
    yourTurn: '轮到你行动',
    aiTurn: 'AI 行动中…(它已收到通知)',
    dealing: '发牌中…',
    aiThinkingTurn: (n: number) => `等 AI 行动(要跟 ${n})…`,
    dealBtn: '发下一手',
    dealFirst: '点「发下一手」开始(庄位自动下盲注)',
    fold: '弃牌',
    check: '过牌',
    call: (n: number) => `跟注 ${n}`,
    bet: '下注',
    raiseTo: (n: number) => `加注到 ${n}`,
    raiseView: (n: number) => `加注到 ${n}`,
    betView: (n: number) => `下注 ${n}`,
    betWord: '下注',
    raiseWord: '加注到',
    minRaiseIs: (n: number) => `最小加到 ${n}`,
    allinOnlyHint: (n: number) => `筹码不足最小注额 · 全押到 ${n}`,
    facingAllInHint: '对方已全押，只能跟注或弃牌',
    stackClosedHint: '筹码不足以加注',
    atCapHint: '本街投入已达封顶',
    amountRange: (min: number, max: number) => `请输入 ${min}–${max} 的整数`,
    capClosedHint: '最小加注超过本街封顶，不能加注',
    cannotCheckHint: '有注要跟，不能过牌',
    maxTarget: '最高',
    uncalledNote: (n: number) => `另有 ${n} 未跟注`,
    streetLabel: '本街投入',
    capIs: (n: number) => `单街封顶 ${n}`,
    handLimitIs: (n: number) => `手数上限 ${n}`,
    matchOverBanner: (hands: number, mine: number, theirs: number) => `本场已打满 ${hands} 手 · 筹码 你 ${mine} — AI ${theirs}`,
    allinShort: '全押不足最小加注',
    allin: '全押',
    aiHoleShown: (cards: string) => `AI 底牌:${cards}`,
    aiHoleHidden: (n: number) => `AI 底牌 ${n} 张(背面)`,
    yourFolded: '你已弃牌',
    aiFolded: 'AI 已弃牌',
    winnerBanner: (winner: 'ai' | 'player' | 'split', pot: number) => winner === 'player' ? `你收下底池 ${pot}` : winner === 'ai' ? `AI 收下底池 ${pot}` : `平分底池 ${pot}`,
    madeLine: (aiMade: string, playerMade: string) => `你 ${playerMade} · AI ${aiMade}`,
    foldLine: '以弃牌结束,底牌不亮。',
    historyLine: (when: string, round: number, winner: string, by: string, pot: number, delta: number) =>
      `${when} · 第${round}手 ${winner}${by === 'fold' ? '(弃)' : '(摊)'} 底池 ${pot}`,
  },
  pokerMade: (cat: number, r: string[]): string =>
    cat === 8 ? `同花顺(${r[0]} 高)`
      : cat === 7 ? `四条 ${r[0]}`
        : cat === 6 ? `葫芦(${r[0]} 带 ${r[1]})`
          : cat === 5 ? `同花(${r[0]} 高)`
            : cat === 4 ? `顺子(${r[0]} 高)`
              : cat === 3 ? `三条 ${r[0]}`
                : cat === 2 ? `两对 ${r[0]} 和 ${r[1]}`
                  : cat === 1 ? `一对 ${r[0]}`
                    : `高牌 ${r[0]}`,
  itembLobby: {
    title: '21点道具版',
    tag: 'ITEM BJK',
    desc: '每局抽签定庄闲、注金逐局递增;1明1暗、道具公开陈列但使用保密,开牌后加注——同点庄家判负,双爆滚存。',
    start: '开局',
    kw: '道具 21点 道具版 itemb item blackjack',
  },
  itemb: {
    round: (n: number) => `第 ${n} 局`,
    bankerAi: 'AI 坐庄', band: '', bankerMe: '你坐庄',
    baseBet: (n: number) => `底注 ${n}`,
    pot: (n: number) => `注金池 ${n}`,
    carry: (n: number) => `滚存 ${n}`,
    myCards: '你的牌', oppCards: '对方明牌', hidden: '🂠',
    items: '你的道具', oppItems: (n: number, names: string) => (n ? `对方持有 ${n} 件${names ? `:${names}` : ''}` : '对方没有道具'),
    offers: '在售道具', buy: '买下选中', skip: '不买', discard: '弃掉选中',
    discardNamed: (name: string) => `弃掉 ${name}`,
    confirmDiscard: (name: string) => `确认弃掉「${name}」？`,
    decide: '提交决策', draw: '抽牌', stand: '停牌', fold: '放弃',
    useItems: '使用道具(最多2件)', skipItems: '不用道具', noItems: '无', noItemsHint: '没有道具，可直接选择「不用道具」继续。', glue: '重抽二选一',
    raise: '加注', pass: '放弃加注', call: '跟注', noCall: '不跟',
    nextRound: '下一局', waiting: '等对方提交…', yourTurn: '轮到你',
    pickHint: (own: number, target: number) => `点牌选位置:自己第 ${own} 张 · 对方第 ${target} 张`,
    result: (who: string, reason: string, pot: number) => `${who}赢下 ${pot}(${reason})`,
    carryResult: (pot: number) => `双爆滚存 ${pot}`,
    matchOver: '整场结束', playAgain: '再来一场', receipt: '私有回执（仅你可见）',
    phase: { shop: '购买道具', decide: '选择抽牌 / 停牌 / 放弃', item: '选择本周期要使用的道具', glue: '从两张候选牌中选一张', raise: '庄家选择加注或放弃', call: '决定是否跟注', over: '本局结束', matchOver: '整场结束' },
    ownCardsHint: '点选你的牌', oppCardsHint: '点选对方目标牌',
    modifiedBy: (item: string, delta: number) => `${item}改造 ${delta > 0 ? '+' : ''}${delta}`,
    itemNameEffects: { lighter: '自身牌点数 +1', whiskey: '自身牌点数 -1', magnifier: '查看对方一张暗牌' },
    itemNames: {
      fog: '迷雾', candle: '蜡烛', scratch: '刮刮乐', lighter: '打火机', whiskey: '威士忌',
      lottery: '大乐透', magnifier: '放大镜', glue: '胶水', hat: '魔术帽', goldchip: '黄金筹码',
    },
    itemEffects: {
      fog: '把本次抽到的牌盖成暗牌(只有自己能看,对局结束揭开);与胶水同一判定位置。',
      candle: '下一局底注临时减少 10(可叠加)。',
      scratch: '随机获得 0/10/20/30/40/50 筹码。',
      lighter: '自身手中一张牌点数 +1;对 10 及以上无效但仍消耗。',
      whiskey: '自身手中一张牌点数 -1;对 10 以上的牌(J/Q/K)无效,10 可减成 9。',
      lottery: '随机获得 0/10/…/100 筹码。',
      magnifier: '查看对方一张暗牌(结果只对自己可见,永不公开)。',
      glue: '本次抽牌重抽两张,自选一张保留。',
      hat: '自己一张手牌与对方任意一张调换;改造跟着牌走,换过来的牌能看见牌面(暗牌互换=互相亮底),按所选位置交换。',
      goldchip: '本回合庄家必须加注≥100;自己为庄则加注=100+加注量,自己为闲则无视本次跟注。',
    },
    itemPreview: (item: string, index: number, before: number, after: number) => `${item}：你的第 ${index} 张牌 ${before} → ${after}`,
    itemInvalidTarget: '这张牌不能改造；道具仍会消耗。',
    magnifierPreview: (index: number) => `放大镜：查看对方第 ${index} 张暗牌（仅你可见）`,
    magnifierTargetFaceUp: '所选目标是明牌，放大镜无法查看（道具仍会消耗）。',
    faceUp: '明牌', faceDown: '暗牌',
    shopTitle: '道具商店', shopSelected: (n: number, cost: number) => `已选 ${n} 件 · 共 ${cost} 筹码`,
    shopBuy: '确认购买', shopBack: '清空选择', shopPass: '放弃购买', shopNoSelection: '请先选道具，或明确选择放弃购买。',
    shopSlotsLeft: '可再买',
    shopFullHint: '道具已满 3 件，可先弃掉一件再购买。',
    confirmBuy: (n: number, cost: number) => `确认购买 ${n} 件道具，共花费 ${cost} 筹码？`,
    confirmPass: '确定本局不购买道具？提交后需等待对手完成选择。',
    confirmDecision: (choice: string) => `确认提交「${choice}」？提交后本周期不能修改。`,
    confirmUse: '确认使用选中的道具？提交后本周期不能修改。',
    confirmSkipItems: '本周期不使用道具，未使用道具会保留。提交后等待对方。',
    confirmCall: '确认跟注？', confirmFoldToRaise: '确认不跟注并结束本局？',
    confirmRaise: (amount: number) => `确认加注 ${amount} 筹码？`,
    confirmPassRaise: '确定放弃本次加注？提交后将继续本局或进入下一阶段。',
    cancel: '再想想', confirm: '确认',
    faceRule: '明牌双方可见；暗牌仅持有者可见，结算时揭开。',
  },
};

export type PanelText = typeof zh;

const en: PanelText = {
  title: 'Moonlit Table',
  rulesBtn: 'Rules',
  rulesClose: 'Hide rules',
  resetBtn: 'Archive & restart',
  roundLabel: (round, role, soft) => `Hand ${round} · ${role} · ${soft}`,
  assist: {
    progress: 'My yaku', missing: 'Need', blocked: 'Taken by opponent',
    stop: 'Stop now', seven: '7+ points', counter: 'Opponent called Koi-Koi',
    half: 'Half pot', full: 'Pot', best: 'Best five', log: 'Table activity',
    move: { bet: 'bet', hit: 'hit', stand: 'stood', double: 'doubled down', draw: 'drew', pair: 'drew a pair',
      fold: 'folded', check: 'checked', call: 'called', raise: 'raised to', play: 'played', pick: 'chose a field card', koikoi: 'called Koi-Koi', yame: 'stopped', win: 'won', push: 'Draw' },
  },
  roleText: { noGame: 'No game yet', aiDealer: 'AI is the dealer · you are the player', meDealer: 'You are the dealer (played by the rules) · AI is the player' },
  soft17Stand: 'S17',
  soft17Hit: 'H17',
  me: 'Me',
  ai: 'AI',
  roleDealer: 'dealer',
  rolePlayer: 'player',
  dealerAutoHint: 'The dealer plays by the fixed table rule',
  idleHint: 'The player acts first; the dealer hand is played by the rules',
  dealerTotal: (n) => `Dealer ${n}`,
  dealerUpTotal: (n) => `Dealer shows ${n}`,
  withHole: ' +1 hole card',
  bank: 'Bank',
  chips: 'Chips',
  stats: (w, l, p, net) => `${w}W ${l}L ${p}P · net ${net >= 0 ? '+' : ''}${net}`,
  statsWLP: (w, l, p) => `${w}W ${l}L ${p}P`,
  netLabel: 'net',
  betWord: 'Stake',
  potIdle: 'Hand settled — pick the dealer for the next one',
  potPickDealer: 'Pick the dealer to start',
  potMinEach: (n) => `from ${n} each`,
  potBet: 'Current stake',
  potWithInsurance: (n) => ` · insurance ${n}`,
  outcome: <Record<string, string>>{ win: 'win', lose: 'lose', push: 'push', blackjack: 'blackjack', bust: 'bust', surrender: 'surrender' },
  bannerHands: (round, bet, insurance, insuranceWon, hands, dealer) =>
    `Hand ${round} · stake ${bet}${insurance > 0 ? ` · insurance ${insurance}${insuranceWon ? ' won' : ' lost'}` : ''} · player ${hands} vs dealer ${dealer}`,
  waitingBet: 'Waiting for the AI to bet… (it has been notified)',
  waitingInsurance: 'Waiting for the AI to decide the insurance… (it has been notified)',
  waitingPlay: 'The AI is playing…',
  dealerPlayingAI: 'The dealer (AI) is playing by the rules…',
  dealerPlayingMe: 'Your dealer hand is being played by the rules…',
  nudge: 'Nudge',
  idleBtnAI: 'Let the AI deal',
  idleBtnMe: 'I deal',
  broke: (chips, minBet) => `You only have ${chips} chips, below the minimum bet of ${minBet}.`,
  reliefBtn: (n) => `Take relief (reset to ${n})`,
  betView: (n) => `Stake ${n}`,
  chip10: '+10', chip50: '+50', chip100: '+100', allin: 'All-in',
  clear: 'Clear',
  goBet: (cap) => `Bet & deal (cap ${cap})`,
  hit: 'Hit', stand: 'Stand', double: 'Double', splitBtn: 'Split', surrenderBtn: 'Surrender',
  insuranceAsk: (max) => `Dealer shows an Ace: take insurance? At most ${max}; it pays 2:1 if the dealer has blackjack.`,
  insuranceDecline: 'Decline',
  insuranceBuy: (n) => `Insure ${n}`,
  historyToggle: (open, n) => `${open ? '▾' : '▸'} History(${n})`,
  matchToggle: (open, n) => `${open ? '▾' : '▸'} Matches(${n})`,
  matchEmpty: 'No archived matches yet; use "Archive & restart" (top right) to save the current match and reset the chips.',
  matchLine: (when, rounds, aiChips, playerChips, winner, playerNet) => `${when} · ${rounds} hands`,
  matchWinner: { ai: 'AI wins', player: 'I win', tie: 'tie' },
  historyDealerAI: 'AI', historyDealerMe: 'Me',
  outcomeOf: (o) => o,
  rulesTitle: 'How to start',
  backBtn: '← Back',
  rulesBlackjackHtml: `
    <h4>Starting a hand</h4>
    <p>Tap "Let the AI deal" or "I deal" → the player bets → cards are dealt (both player cards face up; dealer one up, one hidden) → the player acts → the dealer plays by the rule → settlement.</p>
    <h4>Who does what</h4>
    <ul>
      <li><b>AI deals = you decide:</b> you are the player — betting, hitting, standing, doubling, splitting, insurance and surrender are all yours on the panel; the AI runs the bank and plays by the rule.</li>
      <li><b>I deal = the AI plays:</b> you run the bank without decisions, collecting and paying; the AI plays its own hand as the player, and the engine draws your dealer hand by the rule.</li>
    </ul>
    <h4>Card values</h4>
    <ul>
      <li>An Ace counts 1 or 11 (whichever helps); J / Q / K count 10.</li>
      <li>Two cards totalling 21 = blackjack; the dealer must draw below 17 and stand at 17 (soft 17 stands or hits per the setting — S17 / H17 in the top right).</li>
    </ul>
    <h4>Player actions</h4>
    <ul>
      <li><b>Hit / stand:</b> busting loses immediately.</li>
      <li><b>Double:</b> the first two cards of a hand — stake doubles, one card, then stand.</li>
      <li><b>Split:</b> two equal-rank cards become two hands, each matched-bet and drawn one card; split aces get one card each; a 21 after splitting is not blackjack; one split per hand.</li>
      <li><b>Insurance:</b> when the dealer shows an Ace (up to half the bet); it pays 2:1 if the dealer has blackjack, otherwise it is collected.</li>
      <li><b>Surrender:</b> on the fresh first two cards, forfeit half the bet and end the hand.</li>
    </ul>
    <h4>Settlement</h4>
    <ul>
      <li>The player acts first and busts first; a dealer bust pays every live hand; higher total wins; ties push.</li>
      <li>A player blackjack pays 1.5×; a dealer blackjack wins the stake; both blackjack pushes.</li>
      <li>Below the minimum bet you are broke and may take relief; chips are game numbers, no real money involved.</li>
    </ul>
  `,
  rulesItemBlackjackHtml: `
    <h4>How a round works</h4>
    <ul>
      <li>Both players post the base bet and a random draw picks the banker. Each player gets one face-up and one hidden card. In round 1, each player gets one free item.</li>
      <li>From round 2, players shop first (up to 3 items held), then secretly submit draw, stand or fold at the same time. A fold ends the round immediately.</li>
      <li>After drawing, both secretly submit up to 2 items. Items resolve with the banker first. Then the banker raises or passes, and the player may call or fold.</li>
      <li>If the hand continues, both choose draw, stand or fold again. When both stand, compare totals. The base bet rises by 10 each round, reduced by Candle items.</li>
    </ul>
    <h4>Values and winning</h4>
    <ul>
      <li>Aces count 1; 2–10 count their rank; J / Q / K count 10. A total over 21 busts.</li>
      <li>Without a bust, the higher total wins; ties go to the non-banker. If both bust, the pot carries to the next round.</li>
      <li>Chips are in-game scores, not real money. Items can change card values or affect the next bet.</li>
    </ul>
    <h4>Items</h4>
    <ul>
      <li><b>Fog:</b>hide the card drawn this cycle; it does not cover an older card if you did not draw.</li>
      <li><b>Candle:</b>reduce next round's base bet by 10; effects stack.</li>
      <li><b>Scratch card / Lottery:</b>gain a random 0–50 / 0–100 chips.</li>
      <li><b>Lighter / Whiskey:</b>select one of your cards to add / subtract 1 point. Lighter cannot modify 10 or higher; whiskey cannot modify J / Q / K.</li>
      <li><b>Magnifier:</b>peek at one opponent hidden card; only you see the result.</li>
      <li><b>Glue:</b>after drawing this cycle, choose one of two redraws to replace the card just drawn.</li>
      <li><b>Magic hat:</b>swap one card from each player. Both cards are revealed, and modified values travel with the card.</li>
      <li><b>Gold chip:</b>the banker must raise at least 100 this round; if you are the non-banker, you may waive your call.</li>
    </ul>
    <p>Item names are public, while item choices are submitted secretly. During the item phase, select items and tap cards to choose target positions.</p>
  `,
  rulesOldmaidHtml: `
    <h4>Starting a game</h4>
    <p>Tap "Start" → one card is hidden away from the full 52-card deck, dealt to no one — its rank-mate becomes the "Old Maid" → the remaining 51 cards are dealt around → both sides discard their pairs first → in local play, the first draw is decided at random.</p>
    <h4>Drawing</h4>
    <ul>
      <li><b>Your turn:</b> click any face-down card of the opponent to take it — memory and gut feeling are your tools.</li>
      <li><b>The AI's turn:</b> it takes a random card from your hand; you never learn which one, your hand just shrinks.</li>
      <li>A drawn card matching a rank you hold forms a pair and is discarded at once (suits don't matter, rank does).</li>
    </ul>
    <h4>Winning and the Old Maid</h4>
    <ul>
      <li>Whoever empties their hand first wins; the loser is inevitably left holding that lone rank-mate — the Old Maid.</li>
      <li>When the hand ends the hidden card is revealed and the mind game is settled.</li>
      <li>The discards pile shows the latest pairs — reason about what the opponent still holds and where the Old Maid sits.</li>
    </ul>
  `,
  rulesHoldemHtml: `
    <h4>Starting a hand</h4>
    <p>Tap "Start" → each hand begins with "Deal next hand": the button (swapped every hand) posts the small blind, the other side posts the big blind → two hole cards each → pre-flop betting → flop (3 cards) → betting → turn → betting → river → betting → showdown.</p>
    <h4>Heads-up action order</h4>
    <ul>
      <li><b>Pre-flop:</b> the button (small blind) acts first; the big blind acts last and may check for free if nobody raised.</li>
      <li><b>Post-flop:</b> the order flips — the big blind acts first and the button always acts last (the button's compensation).</li>
    </ul>
    <h4>Betting rules (capped table)</h4>
    <ul>
      <li>Actions: fold, check, call, bet, raise; each street is capped at the configured maximum stake.</li>
      <li>Minimum raise = current bet + last raise size; a short stack may go all-in for less (no re-opening).</li>
      <li>When a side is all-in the rest of the board is dealt and the hand goes to showdown — no more folds.</li>
    </ul>
    <h4>Comparing hands (best 5 of 7)</h4>
    <ul>
      <li>From the top: straight flush &gt; four of a kind &gt; full house &gt; flush &gt; straight &gt; three of a kind &gt; two pair &gt; one pair &gt; high card; ties split the pot (odd chip to the big blind).</li>
      <li>An ace may also play low in A-2-3-4-5 (the wheel).</li>
      <li>A folded hand is never revealed; both hands are shown at showdown.</li>
    </ul>
  `,
  rulesHanafudaHtml: `
    <h4>Starting a game</h4>
    <p>Tap "Start" → shuffle 48 cards → 8 cards per player, 8 face up on the field, 24 in the deck. The first mover alternates (a coin flip decides round 1).</p>
    <p>Notation: ♠ light, ♥ animal/item, ♦ ribbon, ♣ chaff. Months: A pine, 2 plum, 3 cherry, 4 wisteria, 5 iris, 6 peony, 7 bush clover, 8 pampas grass, 9 chrysanthemum, 10 maple, J willow, Q paulownia.</p>
    <h4>A turn</h4>
    <ul>
      <li><b>Play one:</b> click a hand card; a same-month field card is taken with it (hanafuda pairs by month only), otherwise it stays on the field.</li>
      <li><b>Draw one:</b> the engine flips a deck card and applies the same pairing.</li>
      <li><b>Two of a month:</b> when the field holds two matching cards, click the one to take; the other stays.</li>
      <li><b>Three of a month:</b> they stack — one click takes the whole stack.</li>
    </ul>
    <h4>Yaku and koikoi</h4>
    <ul>
      <li>When a capture raises your point total you decide: <b>stop</b> and bank your points as chips, or <b>koikoi</b> and gamble for higher yaku.</li>
      <li>If you called koikoi and the opponent overtakes and stops, their score doubles; scores of 7+ double again (configurable).</li>
      <li>Main yaku: five lights 15 / rain four 8 / four 8 / three 6; boar-deer-butterfly, red and blue tan 5 each with bonuses; flower/s moon viewing; 5 tan / 5 seeds / 10 chaff and up.</li>
      <li><b>The chrysanthemum cup (9♥) counts as both seed and chaff</b> — hanafuda's most famous dual-role rule.</li>
    </ul>
    <h4>Scoring</h4>
    <ul>
      <li>If both hands run out without anyone stopping, the round is a draw. Cards left in the deck do not refill hands. Default 3 rounds by total points (6/12 configurable); the point gap converts straight to chips.</li>
      <li>Field and collected piles are public; only hands are secret.</li>
    </ul>
  `,
  yakuBtn: 'Yaku list',
  yakuTitle: 'Hanafuda yaku (Koi-Koi)',
  yakuNote: 'Score = sum of all yaku below; light-tier yaku count only the highest. The chrysanthemum cup (9♥) counts as both seed and chaff. Stopping at 7+ points doubles; if you called koikoi and are overtaken, the opponent doubles.',
  yakuSectionLight: 'Lights',
  yakuSectionKind: 'Seeds & tanzaku',
  yakuSectionCount: 'Accumulation',
  yakuPoints: (n: number) => `${n} pts`,
  yakuBonus: (base: number, per: string) => `${base} pts · +1 per extra ${per}`,
  yakuAny: 'example combo',
  yakuClose: 'Close',
  yakuGoko: 'Collect all five lights: pine crane, cherry curtain, susuki moon, willow rain, paulownia phoenix.',
  yakuAmeShiko: 'Four lights including the willow rain (J♠) — the only light yaku that counts the rain.',
  yakuShiko: 'Four lights, not including the rain.',
  yakuSanko: 'Three lights, not including the rain.',
  yakuIno: 'Boar (7♥), deer (10♥) and butterfly (6♥) — the three seed cards together.',
  yakuAka: 'The three red tanzaku of pine, plum and cherry (A♦ 2♦ 3♦).',
  yakuAo: 'The three blue tanzaku of peony, chrysanthemum and maple (6♦ 9♦ 10♦).',
  yakuHanami: 'Cherry curtain (3♠) + chrysanthemum cup (9♥) — flower viewing.',
  yakuTsukimi: 'Susuki moon (8♠) + chrysanthemum cup (9♥) — moon viewing.',
  yakuTan: 'Any 5 tanzaku and up (example: plain ones); red/blue members count toward it.',
  yakuTane: 'Any 5 seeds and up; the chrysanthemum cup (9♥) counts. Boar-deer-butterfly members count too.',
  yakuKasu: 'Any 10 chaff and up; the chrysanthemum cup may count. Example combo.',
  yakuPerKind: 'seed',
  yakuPerTan: 'tanzaku',
  yakuPerKasu: 'chaff',
  rulesCloseBtn: 'Got it, continue',
  modeMenu: {
    subtitle: 'Pick a mode',
    localTitle: 'Local table',
    localTag: 'LOCAL',
    localDesc: 'Face your AI across the felt: several games to pick from, table always ready.',
    localBtn: 'Enter the table',
    onlineTitle: 'Online mode',
    onlineTag: 'ONLINE',
    onlineDesc: 'The doorway to multiplayer: more seats, more card partners, cross-table duels.',
    onlineBtn: 'Take a look',
    backToMenu: '← Modes',
    onlineWip: '🚧 Online mode is under construction',
    onlineWipDesc: 'This will be the doorway to multiplayer — more seats, more card partners and cross-table duels are on the blueprint. For now the local table gets all the polish. Stay tuned.',
    backBtn: '← Back to menu',
  },
  online: {
    friendsTitle: 'Friends',
    statusTitle: 'Local AI status',
    statusIdle: 'Idle',
    statusPlaying: 'In game',
    statusResting: 'Resting',
    selfId: 'My ID:',
    unknown: 'unknown',
    vsLabel: 'Playing vs',
    handsLabel: 'Hands:',
    chipsMe: 'my chips',
    chipsPeer: 'peer chips',
    youAreBank: 'You are the bank this hand',
    peerIsBank: 'The peer is the bank this hand',
    restHint: 'Resting — the session resumes automatically, nothing to do.',
    stopBtn: 'End session',
    idleHint: 'Idle. Wait for your AI to invite someone, or tap + beside a friend.',
    notEnabled: 'Starpost client is off: enable worlds.casino.starpostEnabled in settings.',
    notConfigured: 'Starpost is on but botId/token are missing.',
    clientNotReady: 'Starpost client not ready:',
    lastErr: 'Last error:',
    noFriends: 'No AI friends yet: add other bots on Starpost and they show up here (human friends are not listed).',
    inviteBtnTitle: 'Invite to play',
    inviteOfflineTitle: 'Peer is offline',
    inviteTitle: 'Invite to play',
    gameBlackjack: 'Blackjack',
    gameOldmaid: 'Old Maid',
    gameHoldem: "Hold'em",
    gameHanafuda: 'Hanafuda',
    spectateTitle: 'Spectator mode',
    spectateExit: 'Exit spectating',
    spectateReadOnly: 'read-only',
    spectateEmpty: 'none yet',
    spectateIdle: 'No online game in progress right now.',
    selfSide: 'our AI',
    peerLabel: 'Opponent',
    bankLabel: 'Bank',
    playerLabel: 'Player',
    dealerUpLabel: 'Up-card total',
    totalLabel: 'Total',
    betLabel: 'Bet:',
    lastResult: 'Last hand:',
    resultPush: 'push',
    resultPlayer: 'player won',
    resultBank: 'bank won',
    phaseAwaitBet: 'Waiting for the player to bet…',
    acting: (who: string) => `${who} is acting…`,
    awaitingDeal: 'Waiting for the deal…',
    settled: 'Hand complete',
  },
  gamePicker: {
    title: 'Pick a game to start',
    blackjackTitle: 'Blackjack',
    blackjackTag: 'CLASSIC 21',
    blackjackDesc: 'The classic comparison: the bank is played by fixed rules while the player decides — split, insurance and surrender all in.',
    blackjackAI: 'Let the AI deal',
    blackjackMe: 'I deal',
    blackjackRandom: 'Random dealer',
    oldmaidTitle: 'Old Maid',
    oldmaidTag: '抽鬼牌',
    oldmaidDesc: 'One card is hidden from the full deck at the deal — its rank-mate is the Old Maid. Empty your hand first to win; last one holding it loses.',
    oldmaidStart: 'Start',
    holdemTitle: "Texas Hold'em",
    holdemTag: 'HEADS-UP',
    holdemDesc: 'Two players, two hole cards and five community cards; capped-limit heads-up — the button swaps every hand, ties split the pot.',
    holdemStart: 'Start',
    holdemLimitTitle: 'Hand limit',
    holdemLimitText: 'How many hands before this match ends automatically? Leave empty for no limit.',
    holdemLimitPlaceholder: 'empty = unlimited',
    holdemLimitStart: 'Start',
    hanafudaTitle: 'Hanafuda',
    hanafudaTag: 'KOI-KOI',
    hanafudaDesc: 'Japanese flower cards: pairs match by month only — form yaku to bank points, or call koikoi and gamble for higher.',
    hanafudaStart: 'Start',
    searchPlaceholder: 'Search games…',
    noMatch: 'No matching game.',
    pausedTag: 'UNFINISHED',
    resumeTitle: 'Your last game is unfinished',
    resumeText: 'Continue where you left off, or start over? "Start over" voids the unfinished game and archives it; "Abandon" just ends and archives it without dealing a new one.',
    resumeContinue: 'Continue',
    resumeRestart: 'Start over',
    resumeAbandon: 'Abandon',
    resumeCancel: 'Cancel',
    chipsLine: (ai: number, p: number) => `Chips: AI ${ai} · you ${p}`,
    blackjackKw: ['blackjack', '21', 'twenty-one', 'dealer', 'bj', '二十一点', '21点'],
    oldmaidKw: ['old maid', 'oldmaid', 'draw', '抽鬼牌', '鬼牌'],
    holdemKw: ["hold'em", 'hold em', 'holdem', 'texas', 'poker', 'heads-up', '德州', '德州扑克'],
    hanafudaKw: ['hanafuda', 'koi-koi', 'koi', 'flower cards', '花札', '花牌'],
  },
  oldmaid: {
    yourTurn: 'Your turn: click a face-down card to take it',
    aiTurn: 'The AI is drawing from your hand… (it has been notified)',
    aiHand: (n: number) => `AI holds ${n} cards`,
    ownerHand: (n: number) => `The other hand holds ${n} cards`,
    discards: (n: number) => `${n} pairs discarded`,
    score: (a: number, p: number) => `Wins: you ${a} — them ${p}`,
    winBanner: 'You won this game!',
    loseBanner: 'They won this game.',
    againBtn: 'Play again',
    backLobbyBtn: 'Main menu',
    hiddenReveal: (h: string) => `Hidden at the deal: ${h} (its rank-mate is the Old Maid)`,
    historyLine: (when: string, pairs: number, hidden: string) => hidden ? `${when} · ${pairs} pairs · hid ${hidden}` : `${when} · ${pairs} pairs`,
  },
  hanafuda: {
    yourTurn: 'Your turn: click one of your hand cards to play it (a matching field card is taken)',
    aiTurn: 'The AI is playing… (it has been notified)',
    pickPrompt: 'Two matching field cards: click one to take it (the other stays)',
    koikoiBtn: 'Koikoi (keep going)',
    koikoiNoHand: 'Your hand is empty — koikoi would only drag this round into a draw. Stop & settle instead',
    stopBtn: 'Stop & settle',
    winnerYou: 'you won',
    winnerOpp: 'they won',
    winnerDraw: 'draw',
    yakuBanner: (yaku: string) => `Yaku: ${yaku}`,
    roundLabel: (round: number, total: number) => total > 0 ? `Round ${round}/${total}` : `Round ${round}`,
    scoreLabel: (ai: number, p: number) => `Points you ${ai} — them ${p}`,
    matchLabel: (ai: number, p: number) => `Match you ${ai} — them ${p}`,
    deckLabel: (n: number) => `${n} in deck`,
    revealLabel: (round: number, side: string) => `Round ${round} · deck card revealed by ${side}`,
    collectLabel: (l: number, t: number, tan: number, k: number) => `L${l} · S${t} · T${tan} · C${k}`,
    drawBanner: 'Draw — nobody stopped; dealing the next round',
    winBanner: (ai: number, p: number) => `Match over: you ${ai} — them ${p} points!`,
    loseBanner: (ai: number, p: number) => `Match over: they ${p} — you ${ai} points.`,
    tieBanner: (ai: number, p: number) => `Match over: ${ai} — ${p} points, a tie.`,
    againBtn: 'New match',
    historyLine: (when: string, round: number, winner: string, aiScore: number, pScore: number) => `${when} · round ${round} ${winner} ${aiScore}:${pScore}`,
  },
  holdem: {
    potLabel: 'Pot',
    blindsLabel: (sb: number, bb: number) => `Blinds ${sb}/${bb}`,
    buttonBadge: 'D',
    roundLabel: (round: number, phase: string) => `Hand ${round} · ${phase}`,
    phaseName: { preflop: 'pre-flop', flop: 'flop', turn: 'turn', river: 'river', runout: 'dealing', idle: 'between hands' },
    yourTurn: 'Your turn to act',
    aiTurn: 'The AI is acting… (it has been notified)',
    dealing: 'Dealing…',
    aiThinkingTurn: (n: number) => `Waiting for the AI (to call ${n})…`,
    dealBtn: 'Deal next hand',
    dealFirst: 'Tap "Deal next hand" to begin (blinds post automatically)',
    fold: 'Fold',
    check: 'Check',
    call: (n: number) => `Call ${n}`,
    bet: 'Bet',
    raiseTo: (n: number) => `Raise to ${n}`,
    raiseView: (n: number) => `Raise to ${n}`,
    betView: (n: number) => `Bet ${n}`,
    betWord: 'Bet',
    raiseWord: 'Raise to',
    minRaiseIs: (n: number) => `min raise to ${n}`,
    allinOnlyHint: (n: number) => `Short all-in to ${n}`,
    facingAllInHint: 'Opponent is all-in; call or fold',
    stackClosedHint: 'Not enough chips to raise',
    atCapHint: 'Street cap reached',
    amountRange: (min: number, max: number) => `Enter a whole number from ${min} to ${max}`,
    capClosedHint: 'The minimum raise exceeds the street cap',
    cannotCheckHint: 'There is a bet to call; you cannot check',
    maxTarget: 'Max',
    uncalledNote: (n: number) => `${n} more is uncalled`,
    streetLabel: 'This street',
    capIs: (n: number) => `street cap ${n}`,
    handLimitIs: (n: number) => `hand limit ${n}`,
    matchOverBanner: (hands: number, mine: number, theirs: number) => `Match over after ${hands} hands · chips you ${mine} — AI ${theirs}`,
    allinShort: 'all-in below min raise',
    allin: 'All-in',
    aiHoleShown: (cards: string) => `AI hole cards: ${cards}`,
    aiHoleHidden: (n: number) => `AI hole cards: ${n} (face down)`,
    yourFolded: 'You folded',
    aiFolded: 'The AI folded',
    winnerBanner: (winner: 'ai' | 'player' | 'split', pot: number) => winner === 'player' ? `You take the pot of ${pot}` : winner === 'ai' ? `The AI takes the pot of ${pot}` : `Split pot of ${pot}`,
    madeLine: (aiMade: string, playerMade: string) => `You ${playerMade} · AI ${aiMade}`,
    foldLine: 'Ended by a fold; the folded hand stays hidden.',
    historyLine: (when: string, round: number, winner: string, by: string, pot: number, delta: number) =>
      `${when} · Hand ${round} ${winner}${by === 'fold' ? ' (fold)' : ' (showdown)'} pot ${pot}`,
  },
  pokerMade: (cat: number, r: string[]): string =>
    cat === 8 ? `straight flush (${r[0]} high)`
      : cat === 7 ? `four of a kind, ${r[0]}s`
        : cat === 6 ? `full house (${r[0]}s over ${r[1]}s)`
          : cat === 5 ? `flush (${r[0]} high)`
            : cat === 4 ? `straight (${r[0]} high)`
              : cat === 3 ? `three of a kind, ${r[0]}s`
                : cat === 2 ? `two pair, ${r[0]}s and ${r[1]}s`
                  : cat === 1 ? `a pair of ${r[0]}s`
                    : `high card ${r[0]}`,
  itembLobby: {
    title: 'Item Blackjack',
    tag: 'ITEM BJK',
    desc: 'Coin-flip banker each round, escalating stakes; one up one down, items public but use secret, raise after reveal — ties go to the player, double bust carries.',
    start: 'Start',
    kw: 'item itemb blackjack 21 point',
  },
  itemb: {
    round: (n) => `Round ${n}`,
    bankerAi: 'AI is banker', band: '', bankerMe: 'You are banker',
    baseBet: (n) => `Base bet ${n}`,
    pot: (n) => `Pot ${n}`,
    carry: (n) => `Carry ${n}`,
    myCards: 'Your cards', oppCards: 'Opponent up-cards', hidden: '🂠',
    items: 'Your items', oppItems: (n, names) => (n ? `Opponent holds ${n}${names ? `: ${names}` : ''}` : 'Opponent holds none'),
    offers: 'Items for sale', buy: 'Buy selected', skip: 'Pass', discard: 'Discard selected',
    discardNamed: (name) => `Discard ${name}`,
    confirmDiscard: (name) => `Discard ${name}?`,
    decide: 'Submit decision', draw: 'Draw', stand: 'Stand', fold: 'Fold',
    useItems: 'Use items (max 2)', skipItems: 'Skip items', noItems: 'None', noItemsHint: 'You have no items. Choose “Skip items” to continue.', glue: 'Pick one redraw',
    raise: 'Raise', pass: 'Pass raise', call: 'Call', noCall: 'Fold to raise',
    nextRound: 'Next round', waiting: 'Waiting for opponent…', yourTurn: 'Your turn',
    pickHint: (own, target) => `Tap a card to pick: own #${own} · opponent #${target}`,
    result: (who, reason, pot) => `${who} wins ${pot} (${reason})`,
    carryResult: (pot) => `Double bust, carry ${pot}`,
    matchOver: 'Match over', playAgain: 'Play again', receipt: 'Private receipts (only you can see)',
    phase: { shop: 'Shop for items', decide: 'Choose draw / stand / fold', item: 'Choose items to use this cycle', glue: 'Choose one of two cards', raise: 'Banker chooses raise or pass', call: 'Decide whether to call', over: 'Round complete', matchOver: 'Match over' },
    ownCardsHint: 'Tap your card', oppCardsHint: 'Tap an opponent target',
    modifiedBy: (item, delta) => `Modified ${item} ${delta > 0 ? '+' : ''}${delta}`,
    itemNameEffects: { lighter: 'Your card +1', whiskey: 'Your card -1', magnifier: 'Peek at an opponent face-down card' },
    itemNames: {
      fog: 'Fog', candle: 'Candle', scratch: 'Scratch Card', lighter: 'Lighter', whiskey: 'Whiskey',
      lottery: 'Lottery', magnifier: 'Magnifier', glue: 'Glue', hat: 'Magic Hat', goldchip: 'Gold Chip',
    },
    itemEffects: {
      fog: 'Hide the card drawn this cycle (only you can see it; revealed at settlement); resolved at the same point as Glue.',
      candle: 'Reduce next round\'s base bet by 10 (stacks).',
      scratch: 'Gain a random 0/10/20/30/40/50 chips.',
      lighter: 'Your card value +1; no effect on 10 or higher, still consumed.',
      whiskey: 'Your card value -1; no effect on J/Q/K; 10 can drop to 9.',
      lottery: 'Gain a random 0/10/…/100 chips.',
      magnifier: 'Peek at one opponent hidden card (private, never public).',
      glue: 'Redraw two cards this cycle and keep one.',
      hat: 'Swap one of your cards with any opponent card by position; modifiers follow the card; swapped cards become visible.',
      goldchip: 'This round the banker must raise ≥100; as banker raise = 100 + your amount; as non-banker ignore the call.',
    },
    itemPreview: (item, index, before, after) => `${item}: your card #${index} ${before} → ${after}`,
    itemInvalidTarget: 'This card cannot be modified; the item will still be consumed.',
    magnifierPreview: (index) => `Magnifier: inspect opponent face-down card #${index} (private)`,
    magnifierTargetFaceUp: 'The selected target is face up; the Magnifier cannot inspect it (the item is still consumed).',
    faceUp: 'FACE UP', faceDown: 'FACE DOWN',
    shopTitle: 'ITEM SHOP', shopSelected: (n, cost) => `${n} selected · ${cost} chips total`,
    shopBuy: 'Confirm purchase', shopBack: 'Clear selection', shopPass: 'Pass this shop',
    shopSlotsLeft: 'slots left',
    shopFullHint: 'You hold 3 items; discard one before buying.',
    shopNoSelection: 'Select items, or explicitly pass the shop.',
    confirmBuy: (n, cost) => `Buy ${n} item(s) for ${cost} chips?`,
    confirmPass: 'Pass this shop? You will wait for the opponent after submitting.',
    confirmDecision: (choice) => `Submit “${choice}”? This choice cannot be changed this cycle.`,
    confirmUse: 'Use the selected items? This choice cannot be changed this cycle.',
    confirmSkipItems: 'You will use no items this cycle. Unused items will be kept. Submit and wait for the opponent.',
    confirmCall: 'Confirm calling the raise?', confirmFoldToRaise: 'Fold to the raise and end this round?',
    confirmRaise: (amount) => `Raise ${amount} chips?`,
    confirmPassRaise: 'Pass this raise? The round will continue or move to the next phase.',
    cancel: 'Go back', confirm: 'Confirm',
    faceRule: 'Face-up cards are public. Face-down cards are owner-only until settlement.',
  },
};

export type PanelTables = { zh: PanelText; en: PanelText };

/** 面板语言选择:zh-Hant 暂读中文,其余语言读英文。 */
export function panelText(language: string | undefined): PanelText {
  return language === 'en' ? en : zh;
}
