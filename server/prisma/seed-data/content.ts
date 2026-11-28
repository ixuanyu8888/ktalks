/**
 * 静态学习内容以原型 ktalk_prd_v2_0_3.html 为基础
 *  - DAILY_WORDS：每日单词 12 个
 *  - CHUNK_DICT：每日句型重点短语
 *  - TRACKS：每日句型 3 条主线
 *  - READINGS：原型阅读库，首批取前 5 篇
 */

export type ChunkSeed = {
  canonicalForm: string;
  ipa: string;
  zh: string;
  stress?: string;
  exampleEn?: string;
  exampleZh?: string;
  category?: string;
  domainTags: string[];
  circle?: 'TRADE' | 'LIFE' | 'SOCIAL';
  variants: string[];
};

export const chunkId = (canonical: string) =>
  'chk_' + canonical.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

// ---------------------------------------------------------------------------
// 每日单词 12 个（原型 DAILY_WORDS）
// ---------------------------------------------------------------------------
export const DAILY_WORDS: ChunkSeed[] = [
  { canonicalForm: 'push back the schedule', ipa: '/pʊʃ bæk ðə ˈskedʒ.uːl/', zh: '推迟排期 / 顺延时间表', stress: 'push back · SKED-jool', category: '职场外贸', circle: 'TRADE', domainTags: ['foreign_trade', 'logistics', 'negotiation'], exampleEn: 'Could we push back the schedule by three days due to raw material delays?', exampleZh: '因为原材料延误，我们能把排期顺延三天吗？', variants: ['push the schedule back', 'pushed back the schedule', 'pushing back the schedule', 'pushing back our schedule', 'push back our schedule', 'pushes back the schedule'] },
  { canonicalForm: 'cover the extra freight', ipa: '/ˈkʌv.ər ði ˈek.strə freɪt/', zh: '承担额外运费', stress: 'KUV-er · EK-stra · FRAYT', category: '职场外贸', circle: 'TRADE', domainTags: ['foreign_trade', 'logistics'], exampleEn: 'To make up for the delay, we will cover the extra freight by air.', exampleZh: '为了弥补延误，我们会承担额外的空运运费。', variants: ['covered the extra freight', 'covering the extra freight', 'covers the extra freight', 'cover the additional freight'] },
  { canonicalForm: 'keep you posted', ipa: '/kiːp juː ˈpoʊ.stɪd/', zh: '随时同步最新进展', stress: 'keep you · POH-stid', category: '高频通用', domainTags: ['general', 'foreign_trade', 'daily_life'], exampleEn: 'I will check with the factory and keep you posted before 5 PM.', exampleZh: '我跟工厂核实一下，下午五点前随时同步你进展。', variants: ['keep u posted', 'kept you posted', 'keeping you posted', 'keep you updated'] },
  { canonicalForm: 'sort it out', ipa: '/sɔːrt ɪt aʊt/', zh: '理顺搞定 / 妥善解决', stress: 'SORT · i-dout', category: '日常生活', circle: 'LIFE', domainTags: ['daily_life', 'housing', 'general'], exampleEn: 'Do not worry about the heater—I will call the technician and sort it out today.', exampleZh: '别担心暖气的事，我今天叫维修师傅过来搞定。', variants: ['sorted it out', 'sorting it out', 'sorts it out', 'sort this out', 'sort that out'] },
  { canonicalForm: 'cut it close', ipa: '/kʌt ɪt kloʊs/', zh: '时间卡得很紧 / 险些赶不上', category: '高频通用', domainTags: ['general', 'logistics', 'travel'], exampleEn: 'Booking Friday vessel is cutting it close, so let us finish packing by Wednesday.', exampleZh: '订周五的船时间卡得太紧了，我们周三前完成装箱吧。', variants: ['cutting it close', 'cuts it close', 'cut it too close', 'cutting it too close'] },
  { canonicalForm: 'on the same page', ipa: '/ɒn ðə seɪm peɪdʒ/', zh: '达成共识 / 信息对齐', category: '职场外贸', circle: 'TRADE', domainTags: ['foreign_trade', 'teamwork', 'meeting'], exampleEn: 'Let us do a five-minute call just to make sure we are on the same page.', exampleZh: '咱们通个五分钟电话，确保双方信息完全对齐。', variants: ['on the same page'] },
  { canonicalForm: 'loop you in', ipa: '/luːp juː ɪn/', zh: '把你拉进沟通圈 / 抄送同步', category: '职场外贸', circle: 'TRADE', domainTags: ['foreign_trade', 'teamwork', 'email'], exampleEn: 'Once the forwarder confirms the container number, I will loop you in on the email.', exampleZh: '货代一确认柜号，我就在邮件里把你拉进来。', variants: ['looped you in', 'looping you in', 'loop him in', 'loop her in', 'loop them in'] },
  { canonicalForm: 'touch base', ipa: '/tʌtʃ beɪs/', zh: '简短碰一下 / 联系同步', category: '职场外贸', circle: 'TRADE', domainTags: ['foreign_trade', 'meeting', 'teamwork'], exampleEn: 'Let us touch base on Thursday morning to confirm the final packing list.', exampleZh: '咱们周四上午简短碰一下，确认最终装箱单。', variants: ['touched base', 'touching base', 'touches base'] },
  { canonicalForm: 'work around it', ipa: '/wɜːrk əˈraʊnd ɪt/', zh: '想办法绕开解决 / 灵活变通', category: '职场外贸', circle: 'TRADE', domainTags: ['foreign_trade', 'logistics', 'problem_solving'], exampleEn: 'Even if the port is congested, we can ship via Shenzhen to work around it.', exampleZh: '哪怕港口拥堵，我们也可以改走深圳港来灵活绕开。', variants: ['worked around it', 'working around it', 'work around that', 'work around this'] },
  { canonicalForm: 'ballpark figure', ipa: '/ˈbɔːl.pɑːrk ˈfɪɡ.jər/', zh: '大概数字 / 粗略估价', category: '职场外贸', circle: 'TRADE', domainTags: ['foreign_trade', 'pricing', 'negotiation'], exampleEn: 'Could you give me a ballpark figure for 500 aluminum cases before Monday?', exampleZh: '周一前你能先给我一个 500 个铝合金外壳的大概报价吗？', variants: ['ballpark figures', 'ballpark number', 'ballpark price'] },
  { canonicalForm: 'sign off on', ipa: '/saɪn ɒf ɒn/', zh: '签字批准 / 最终拍板', category: '职场外贸', circle: 'TRADE', domainTags: ['foreign_trade', 'approval', 'quality'], exampleEn: 'We can start mass production as soon as your team signs off on the golden sample.', exampleZh: '你们团队一拍板确认首件样品，我们就立刻启动量产。', variants: ['signs off on', 'signed off on', 'signing off on'] },
  { canonicalForm: 'run it by you', ipa: '/rʌn ɪt baɪ juː/', zh: '先跟你过一下 / 征求你意见', category: '高频通用', domainTags: ['general', 'teamwork'], exampleEn: 'Before I send the revised quote to the client, I want to run it by you first.', exampleZh: '发给客户修改后的报价单之前，我想先跟你过一下。', variants: ['ran it by you', 'running it by you', 'run this by you', 'run that by you'] },
];

// ---------------------------------------------------------------------------
// 每日句型补充短语（原型 CHUNK_DICT 中不在每日单词里的部分）
// ---------------------------------------------------------------------------
export const SENTENCE_EXTRA_CHUNKS: ChunkSeed[] = [
  { canonicalForm: 'split the cost', ipa: '/splɪt ðə kɒst/', zh: '平摊费用', stress: 'SPLIT · the · KOST', category: '日常生活', circle: 'LIFE', domainTags: ['daily_life', 'housing', 'money'], exampleEn: 'If we replace the filter, we can split the cost.', variants: ['splitting the cost', 'splits the cost', 'split the bill', 'split the costs'] },
  { canonicalForm: 'late check-out', ipa: '/leɪt ˈtʃek.aʊt/', zh: '延迟退房', stress: 'LATE · CHEK-out', category: '日常生活', circle: 'LIFE', domainTags: ['travel', 'hotel'], exampleEn: 'Would it be possible to get a late check-out until 2 PM?', variants: ['late checkout', 'late check out'] },
  { canonicalForm: 'complimentary upgrade', ipa: '/ˌkɒm.plɪˈmen.tər.i ˈʌp.ɡreɪd/', zh: '免费升级房型', stress: 'kom-pli-MEN-ta-ree · UP-grade', category: '日常生活', circle: 'LIFE', domainTags: ['travel', 'hotel'], exampleEn: 'We arranged a complimentary upgrade to a corner suite.', variants: ['complimentary upgrades', 'free upgrade'] },
];

/**
 * 首周规则 4「开聊前先给 1 个现成短语」中「日常轻松社交」圈层的起手短语。
 * 原型只给了外贸圈示例（push back the schedule），生活圈复用 sort it out，
 * 社交圈原型无对应短语，这里补充 1 个最常用的寒暄短语。
 */
export const STARTER_EXTRA_CHUNKS: ChunkSeed[] = [
  { canonicalForm: 'catch up', ipa: '/kætʃ ʌp/', zh: '叙叙旧 / 聊聊近况', stress: 'KATCH · up', category: '日常社交', circle: 'SOCIAL', domainTags: ['social', 'coffee', 'friendship'], exampleEn: 'Let us catch up over coffee this weekend.', exampleZh: '这周末一起喝杯咖啡聊聊近况吧。', variants: ['catching up', 'caught up', 'catches up'] },
];

const SECOND_NATURE = {
  canonicalForm: 'second nature', ipa: '/ˌsek.ənd ˈneɪ.tʃər/', zh: '习以为常、变成第二天性',
  variants: ['second nature'], domainTags: ['general', 'learning'],
};

/** 好友「不会说」提示引用的补充词块。 */
export const FRIEND_OPTION_CHUNKS: ChunkSeed[] = [
  { canonicalForm: 'meet halfway', ipa: '/miːt ˌhæfˈweɪ/', zh: '各让一步、达成折中', variants: ['met halfway', 'meeting halfway', 'meet you halfway', 'meet us halfway'], domainTags: ['negotiation', 'foreign_trade'] },
  { canonicalForm: 'recharge your batteries', ipa: '/ˌriːˈtʃɑːrdʒ jər ˈbæt.ər.iz/', zh: '休息一下、恢复精力', variants: ['recharge my batteries', 'recharge our batteries', 'recharge their batteries', 'recharging my batteries'], domainTags: ['social', 'daily_life'] },
  { canonicalForm: 'in writing', ipa: '/ɪn ˈraɪ.tɪŋ/', zh: '以书面形式', variants: [], domainTags: ['bank', 'contract', 'teamwork'] },
  SECOND_NATURE,
  { canonicalForm: 'draw the line', ipa: '/drɔː ðə laɪn/', zh: '划清界限、设定底线', variants: ['draws the line', 'drew the line', 'drawing the line'], domainTags: ['social', 'work_life'] },
  { canonicalForm: 'read between the lines', ipa: '/riːd bɪˈtwiːn ðə laɪnz/', zh: '读懂言外之意', variants: ['reads between the lines', 'reading between the lines'], domainTags: ['social', 'career'] },
  { canonicalForm: 'skin in the game', ipa: '/skɪn ɪn ðə ɡeɪm/', zh: '自身利益也押在这件事上、亲身担责', variants: ['some skin in the game'], domainTags: ['negotiation', 'career'] },
];

// ---------------------------------------------------------------------------
// 每日句型 3 条主线（原型 TRACKS）
// ---------------------------------------------------------------------------
export type TrackSeed = {
  id: string; title: string; circle: 'TRADE' | 'LIFE' | 'SOCIAL'; friendId: string; totalLessons: number;
  lesson: { lessonNo: number; headline: string; meta: string; durationSec: number; en: string; zh: string; chunks: string[]; skeleton: string; drills: { zh: string; en: string }[] };
};

export const TRACKS: TrackSeed[] = [
  {
    id: 'trade', title: '外贸交期与协商', circle: 'TRADE', friendId: 'alex', totalLessons: 4,
    lesson: {
      lessonNo: 2, headline: '原材料晚到三天，如何体面提出推迟排期并承担运费？', meta: 'Alex 急单协商 · 0:22', durationSec: 22,
      en: 'Raw material arrived late at the factory, so we may need to push back the schedule by three days. To make up for it, we will cover the extra freight by air and keep you posted every afternoon.',
      zh: '工厂原材料晚到了，我们可能需要把排期推迟三天。作为弥补，我们会承担额外的空运运费，并且每天下午随时向你同步最新进展。',
      chunks: ['push back the schedule', 'cover the extra freight', 'keep you posted'],
      skeleton: 'Could we push back {{事项}} to {{时间}}?',
      drills: [
        { zh: '1. 问客户能不能把交期推迟到下周五', en: 'Could we push back the delivery date to next Friday?' },
        { zh: '2. 问团队能不能把同步会议推迟到明天上午十点', en: 'Could we push back our sync meeting to 10 AM tomorrow?' },
        { zh: '3. 问客户能不能把验货时间推迟到周四下午', en: 'Could we push back the inspection to Thursday afternoon?' },
      ],
    },
  },
  {
    id: 'rent', title: '租房与生活协商', circle: 'LIFE', friendId: 'hannah', totalLessons: 4,
    lesson: {
      lessonNo: 1, headline: '公寓暖气突发故障，如何礼貌联系房东尽快搞定？', meta: 'Hannah 语音留言 · 0:18', durationSec: 18,
      en: 'Thanks for flagging the heater issue. I will call the technician right away to sort it out, and if we replace the filter, we can split the cost evenly.',
      zh: '谢谢反馈暖气问题。我马上叫维修师傅过来搞定，如果要换滤网的话，我们平均分摊费用。',
      chunks: ['sort it out', 'split the cost'],
      skeleton: 'Could you help {{动作}} so we can {{结果}}?',
      drills: [
        { zh: '1. 问房东能否安排师傅明天上门把暖气搞定', en: 'Could you arrange a technician tomorrow so we can sort it out?' },
        { zh: '2. 问室友愿不愿意把本月水电网费平摊一下', en: "Could we split the cost of this month's utility and internet bills?" },
        { zh: '3. 告诉房东维修确认后随时同步进展', en: 'I will keep you posted once the repair is confirmed.' },
      ],
    },
  },
  {
    // 原型此主线实战按钮指向 Alex；按 PRD v2.1 人设表，酒店场景由 Megan（酒店前台经理）验收
    id: 'travel', title: '机场酒店突发', circle: 'LIFE', friendId: 'megan', totalLessons: 3,
    lesson: {
      lessonNo: 1, headline: '晚班机临时改签，如何在前台自然争取延迟退房？', meta: '精品酒店前台 · 0:16', durationSec: 16,
      en: 'Welcome back! We arranged a complimentary upgrade to a corner suite. Let me know if you need a late check-out tomorrow.',
      zh: '欢迎回来！我们为您安排了免费升级至转角套房。明天如果需要延迟退房请随时告诉我。',
      chunks: ['complimentary upgrade', 'late check-out'],
      skeleton: 'Would it be possible to get {{请求}} until {{时间}}?',
      drills: [
        { zh: '1. 请问明天能不能申请延迟退房到下午两点？', en: 'Would it be possible to get a late check-out until 2 PM tomorrow?' },
        { zh: '2. 请问能不能帮忙寄存行李到晚上七点？', en: 'Would it be possible to store my luggage until 7 PM?' },
        { zh: '3. 请问今天有没有空房可以免费升级一下？', en: 'Would it be possible to get a complimentary upgrade today?' },
      ],
    },
  },
];

// ---------------------------------------------------------------------------
// 每日阅读 10 篇（原型 READINGS）
// ---------------------------------------------------------------------------
export type ReadingSeed = {
  order: number; num: string; category: string; durationMin: number; enTitle: string; zhTitle: string;
  phrases: { canonicalForm: string; ipa: string; zh: string; variants: string[]; domainTags: string[] }[];
  paragraphs: { en: string; zh: string }[];
};

export const READINGS: ReadingSeed[] = [
  {
    order: 1, num: '01', category: '商业视野', durationMin: 3,
    enTitle: 'Why Top Negotiators Pause Before Quoting', zhTitle: '为什么顶级谈判者从不急着报价',
    phrases: [
      { canonicalForm: 'hold their ground', ipa: '/hoʊld ðer ɡraʊnd/', zh: '坚守立场、不轻易松口', variants: ['hold your ground', 'hold our ground', 'held their ground', 'holding their ground', 'hold my ground'], domainTags: ['negotiation', 'foreign_trade'] },
      { canonicalForm: 'leave room to maneuver', ipa: '/liːv ruːm tə məˈnuː.vər/', zh: '留出回旋余地', variants: ['leaves room to maneuver', 'left room to maneuver', 'leaving room to maneuver'], domainTags: ['negotiation', 'foreign_trade'] },
    ],
    paragraphs: [
      { en: 'In cross-border trade, silence often feels uncomfortable. When a buyer asks for your best price on a video call, the instinct is to fill the air immediately with a lower number. Yet seasoned negotiators pause for three full seconds before speaking.', zh: '在跨境贸易中，沉默往往令人不安。当买家在视频会议里询问最低价时，人的本能是立刻报出更低数字。但老练的谈判者开口前会整整停顿三秒。' },
      { en: 'That brief silence signals calm confidence. Experienced sellers hold their ground by asking about volume, payment terms, and delivery windows first, which lets you leave room to maneuver without cutting straight into your margin.', zh: '短暂的停顿传递沉着自信。经验丰富的卖家会先询问起订量、付款条款和交期窗口，从而稳稳坚守立场，在不直接牺牲利润的前提下留出回旋余地。' },
    ],
  },
  {
    order: 2, num: '02', category: '海外生活', durationMin: 2,
    enTitle: 'The Quiet Art of Small Talk in London Pubs', zhTitle: '伦敦酒馆里不着痕迹的寒暄艺术',
    phrases: [
      { canonicalForm: 'break the ice', ipa: '/breɪk ði aɪs/', zh: '打破僵局、自然开启话题', variants: ['breaks the ice', 'broke the ice', 'breaking the ice'], domainTags: ['social', 'daily_life'] },
      { canonicalForm: 'read the room', ipa: '/riːd ðə ruːm/', zh: '察言观色、体察氛围', variants: ['reads the room', 'reading the room'], domainTags: ['social', 'teamwork'] },
    ],
    paragraphs: [
      { en: 'Walk into a neighborhood pub in London on a rainy Friday, and a passing remark about the train delay or unpredictable drizzle is all it takes to break the ice.', zh: '在下雨的周五傍晚走进伦敦社区酒馆，一句随口提到的地铁晚点或细雨，就足以自然打破僵局。' },
      { en: 'Good conversationalists know how to read the room—offering a warm follow-up if the other person leans in, or smiling politely if they prefer a quiet pint.', zh: '懂得聊天的人会察言观色——对方聊兴正浓就顺势接话，对方只想安静喝一杯就微笑止步。' },
    ],
  },
  {
    order: 3, num: '03', category: '外贸实务', durationMin: 4,
    enTitle: 'How Port Delays Reshape Global Supply Chains', zhTitle: '港口拥堵如何重塑全球供应链',
    phrases: [
      { canonicalForm: 'ripple effect', ipa: '/ˈrɪp.əl ɪˈfekt/', zh: '连锁反应、涟漪效应', variants: ['ripple effects'], domainTags: ['logistics', 'foreign_trade'] },
      { canonicalForm: 'build in a buffer', ipa: '/bɪld ɪn ə ˈbʌf.ər/', zh: '预留缓冲时间或余量', variants: ['built in a buffer', 'building in a buffer', 'builds in a buffer', 'build in some buffer'], domainTags: ['logistics', 'foreign_trade', 'schedule'] },
    ],
    paragraphs: [
      { en: 'A two-day congestion outside a major container terminal rarely stays a two-day problem. Missed vessel connections create a ripple effect across rail hubs and retail shelves thousands of miles away.', zh: '大型集装箱码头外两天的拥堵很少只停留在两天。错过的船期会在数千英里外的铁路枢纽和货架上引发连锁反应。' },
      { en: 'Rather than promising razor-thin timelines, smart suppliers build in a buffer of five to seven days when quoting peak-season orders.', zh: '聪明的供应商不再承诺毫无容错的极速交期，而是在旺季报价时主动预留五到七天的缓冲时间。' },
    ],
  },
  {
    order: 4, num: '04', category: '海外生活', durationMin: 2,
    enTitle: 'Morning Coffee Rituals Around the World', zhTitle: '世界各地的晨间咖啡仪式感',
    phrases: [
      { canonicalForm: 'set the pace', ipa: '/set ðə peɪs/', zh: '定下节奏、掌控步调', variants: ['sets the pace', 'setting the pace'], domainTags: ['daily_life', 'social'] },
      { canonicalForm: 'savor the moment', ipa: '/ˈseɪ.vər ðə ˈmoʊ.mənt/', zh: '细细品味当下这一刻', variants: ['savour the moment', 'savored the moment', 'savoring the moment'], domainTags: ['daily_life', 'social'] },
    ],
    paragraphs: [
      { en: 'In Milan, morning coffee is a brisk three-minute choreography at the marble bar. In Melbourne, a flat white is an invitation to linger on a sunlit sidewalk.', zh: '在米兰，晨间咖啡是大理石吧台前利落的三分钟；在墨尔本，一杯澳白则是邀请你在阳光街边慢慢消磨时光。' },
      { en: 'Whether taken standing up or sipped slowly, that first cup helps set the pace for the day and lets you savor the moment before emails arrive.', zh: '无论站着喝完还是细细慢抿，第一杯咖啡都在为一天定下节奏，让你在邮件涌来前细细品味当下。' },
    ],
  },
  {
    order: 5, num: '05', category: '职场沟通', durationMin: 3,
    enTitle: 'Writing Emails That Actually Get Replies', zhTitle: '如何写出真正能收到回复的英文邮件',
    phrases: [
      { canonicalForm: 'get straight to the point', ipa: '/ɡet streɪt tə ðə pɔɪnt/', zh: '直奔主题、切入正题', variants: ['got straight to the point', 'getting straight to the point', 'gets straight to the point'], domainTags: ['email', 'teamwork'] },
      { canonicalForm: 'ball is in their court', ipa: '/bɔːl ɪz ɪn ðer kɔːrt/', zh: '主动权在对方手里', variants: ['ball is in your court', 'ball is in our court', 'ball is in his court', 'ball is in her court'], domainTags: ['negotiation', 'email'] },
    ],
    paragraphs: [
      { en: 'High-response emails follow one golden habit: get straight to the point in the very first sentence. State why you are writing and close with a single clear question.', zh: '高回复率邮件遵循一条黄金法则：第一句话就直奔主题。说明来意，最后以一个清晰的问题收尾。' },
      { en: 'When you remove ambiguity, the ball is in their court—and replying takes ten seconds instead of ten minutes.', zh: '当你消除了模糊地带，主动权就交到了对方手里——回复只需要十秒钟。' },
    ],
  },
  {
    order: 6, num: '06', category: '科技趋势', durationMin: 3,
    enTitle: 'Why Minimalist Products Feel Effortless', zhTitle: '为什么极简产品总让人感到毫不费力',
    phrases: [
      { canonicalForm: 'strip away the noise', ipa: '/strɪp əˈweɪ ðə nɔɪz/', zh: '剔除杂音与多余干扰', variants: ['strips away the noise', 'stripped away the noise', 'stripping away the noise'], domainTags: ['tech', 'design'] },
      SECOND_NATURE,
    ],
    paragraphs: [
      { en: 'Good minimalism is about making sure every single element earns its place. When designers strip away the noise, the eye lands immediately on what matters.', zh: '优秀的极简是确保留下的每个元素都物有所值。当设计师剔除杂音后，视线会立刻落在真正重要的地方。' },
      { en: 'Fluency works the same way: it is about making clear, natural phrases feel like second nature.', zh: '口语流利也是如此：把清晰、地道的常用表达内化为你的第二天性。' },
    ],
  },
  {
    order: 7, num: '07', category: '海外生活', durationMin: 3,
    enTitle: 'Navigating Rent Negotiations Abroad', zhTitle: '海外租房续约与议价的实用策略',
    phrases: [
      { canonicalForm: 'meet halfway', ipa: '/miːt ˌhæfˈweɪ/', zh: '各退一步、折中达成一致', variants: ['meet me halfway', 'meet you halfway', 'met halfway', 'meeting halfway', 'meet us halfway'], domainTags: ['housing', 'negotiation'] },
      { canonicalForm: 'in writing', ipa: '/ɪn ˈraɪ.tɪŋ/', zh: '以书面形式落实确认', variants: ['in writing'], domainTags: ['housing', 'contract'] },
    ],
    paragraphs: [
      { en: 'Start by checking comparable listings nearby. Then send a polite note highlighting your on-time payments and ask if the landlord is willing to meet halfway on the monthly rate.', zh: '先查周边同户型挂牌价，再礼貌写信强调你的按时交租记录，询问房东是否愿意在月租涨幅上各退一步。' },
      { en: 'Whatever terms you agree on, always confirm the updated agreement in writing before signing.', zh: '无论谈成什么条件，签字前务必以书面形式落实确认。' },
    ],
  },
  {
    order: 8, num: '08', category: '商业视野', durationMin: 4,
    enTitle: 'What AI Still Cannot Replace in Human Trust', zhTitle: '在人与人的信任中，AI 依然无法替代什么',
    phrases: [
      { canonicalForm: 'skin in the game', ipa: '/skɪn ɪn ðə ɡeɪm/', zh: '利益攸关、亲自担责', variants: ['skin in the game'], domainTags: ['business', 'negotiation'] },
      { canonicalForm: 'stand behind your word', ipa: '/stænd bɪˈhaɪnd jɔːr wɜːrd/', zh: '言出必行、为承诺兜底', variants: ['stand behind my word', 'stand behind our word', 'stood behind your word', 'stands behind his word'], domainTags: ['business', 'foreign_trade'] },
    ],
    paragraphs: [
      { en: 'Trust is built on accountability, and algorithms do not have skin in the game. A machine cannot stay late at the warehouse or absorb an unexpected fee.', zh: '信任建立在担当之上，而算法并不承担切身利害。机器无法在仓库加班盯货，也无法承担突发费用。' },
      { en: 'Speaking clearly, admitting an error early, and proving you stand behind your word will always outshine a flawless script.', zh: '把话说清楚、趁早坦白失误、用行动证明自己言出必行，永远比完美脚本更有分量。' },
    ],
  },
  {
    order: 9, num: '09', category: '职场沟通', durationMin: 2,
    enTitle: 'Reading Between the Lines in British English', zhTitle: '听懂英式英语里的言外之意',
    phrases: [
      { canonicalForm: 'read between the lines', ipa: '/riːd bɪˈtwiːn ðə laɪnz/', zh: '领会言外之意、读懂潜台词', variants: ['reading between the lines', 'reads between the lines'], domainTags: ['teamwork', 'social'] },
      { canonicalForm: 'with all due respect', ipa: '/wɪð ɔːl djuː rɪˈspekt/', zh: '恕我直言（委婉表达反对）', variants: ['with all due respect'], domainTags: ['meeting', 'negotiation'] },
    ],
    paragraphs: [
      { en: 'Learning to read between the lines saves hours of misunderstanding. Phrases like "That is an interesting proposal" often signal that a plan needs a rethink.', zh: '学会领会言外之意能省去大量误会。像 “That is an interesting proposal” 往往暗示方案需要重新思考。' },
      { en: 'Meanwhile, "with all due respect" is a polite warning that a firm counterpoint is about to follow.', zh: '而 “with all due respect” 则是在礼貌预警：接下来要提出坚决的反驳了。' },
    ],
  },
  {
    order: 10, num: '10', category: '职场沟通', durationMin: 3,
    enTitle: 'The Power of Ending Your Workday on Time', zhTitle: '按时结束一天工作的真正力量',
    phrases: [
      { canonicalForm: 'draw the line', ipa: '/drɔː ðə laɪn/', zh: '划清界限、设定底线', variants: ['draws the line', 'drew the line', 'drawing the line'], domainTags: ['work_life', 'teamwork'] },
      { canonicalForm: 'recharge your batteries', ipa: '/ˌriːˈtʃɑːrdʒ jɔːr ˈbæt.ər.iz/', zh: '充电休整、恢复精力', variants: ['recharge my batteries', 'recharged my batteries', 'recharging my batteries', 'recharge our batteries'], domainTags: ['work_life', 'daily_life'] },
    ],
    paragraphs: [
      { en: 'High performers tend to draw the line at a fixed shutdown hour. Knowing the clock stops at six forces sharper priorities all afternoon.', zh: '高效人士往往在固定下班时间划清界限。知道六点收工，会倒逼你在下午更果断地排定优先级。' },
      { en: 'Stepping away from your laptop gives your mind space to recharge your batteries.', zh: '离开电脑屏幕，大脑才能获得真正充电休整的空间。' },
    ],
  },
];
