/**
 * 实战两级命中检测（第一级本地预处理与词形匹配）+ 纯中文拦截（PRD 6.4）
 */

export const EVA_CHINESE_INTERCEPT_TIP =
  'Eva 提醒：试着用英语回复哦，卡壳可以点右下角「不会说」获取提示。';

export type ChunkCandidate = {
  id: string;
  canonicalForm: string;
  variants: string[];
};

export type LocalChunkHit = {
  chunkId: string;
  canonicalForm: string;
  matchedText: string;
};

const IRREGULAR_LEMMAS: Record<string, string> = {
  pushed: 'push',
  pushing: 'push',
  pushes: 'push',
  covered: 'cover',
  covering: 'cover',
  covers: 'cover',
  kept: 'keep',
  keeping: 'keep',
  keeps: 'keep',
  sorted: 'sort',
  sorting: 'sort',
  sorts: 'sort',
  cutting: 'cut',
  cuts: 'cut',
  looped: 'loop',
  looping: 'loop',
  loops: 'loop',
  touched: 'touch',
  touching: 'touch',
  touches: 'touch',
  worked: 'work',
  working: 'work',
  works: 'work',
  signed: 'sign',
  signing: 'sign',
  signs: 'sign',
  ran: 'run',
  running: 'run',
  runs: 'run',
  split: 'split',
  splitting: 'split',
  splits: 'split',
  caught: 'catch',
  catching: 'catch',
  catches: 'catch',
  met: 'meet',
  meeting: 'meet',
  meets: 'meet',
  built: 'build',
  building: 'build',
  builds: 'build',
  held: 'hold',
  holding: 'hold',
  holds: 'hold',
  left: 'leave',
  leaving: 'leave',
  leaves: 'leave',
  got: 'get',
  gotten: 'get',
  getting: 'get',
  gets: 'get',
  broke: 'break',
  broken: 'break',
  breaking: 'break',
  breaks: 'break',
  drew: 'draw',
  drawn: 'draw',
  drawing: 'draw',
  draws: 'draw',
  stood: 'stand',
  standing: 'stand',
  stands: 'stand',
  savoured: 'savor',
  savoring: 'savor',
  savours: 'savor',
  savour: 'savor',
  recharged: 'recharge',
  recharging: 'recharge',
  recharges: 'recharge',
  u: 'you',
  checkout: 'check out',
};

const PRONOUN_WILDCARDS = new Set(['you', 'me', 'him', 'her', 'us', 'them', 'your', 'my', 'our', 'their', 'this', 'that', 'it']);

/** PRD 6.4 第一关：<10ms 纯中文拦截（中文占比 > 60% 或纯中文无英文词时拦截） */
export function isChineseDominant(text: string): {
  blocked: boolean;
  hanCount: number;
  letterCount: number;
  ratio: number;
} {
  const hanCount = text.match(/\p{Script=Han}/gu)?.length ?? 0;
  const letterCount = text.match(/[a-zA-Z]/g)?.length ?? 0;
  if (hanCount === 0) {
    return { blocked: false, hanCount: 0, letterCount, ratio: 0 };
  }
  if (letterCount === 0) {
    return { blocked: true, hanCount, letterCount: 0, ratio: 1 };
  }
  const ratio = hanCount / (hanCount + letterCount);
  const ratioToLetters = hanCount / letterCount;
  // 兼容前端 chineseDominant (han / letters > 0.6) 与 PRD 中文占比 > 60%
  const blocked = ratioToLetters > 0.6 || ratio > 0.6;
  return {
    blocked,
    hanCount,
    letterCount,
    ratio: Number(ratio.toFixed(3)),
  };
}

export function normalizeEnglish(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’]s\b/g, ' s')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function lemmatizeWord(word: string): string {
  const w = word.toLowerCase().trim();
  if (!w) return '';
  if (IRREGULAR_LEMMAS[w]) return IRREGULAR_LEMMAS[w];
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 3 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('es')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

function lemmatizeTokens(text: string): string[] {
  const norm = normalizeEnglish(text);
  if (!norm) return [];
  return norm
    .split(' ')
    .flatMap((t) => lemmatizeWord(t).split(' '))
    .filter(Boolean);
}

function tokensEqualWithWildcards(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    if (PRONOUN_WILDCARDS.has(a[i]) && PRONOUN_WILDCARDS.has(b[i])) continue;
    return false;
  }
  return true;
}

/**
 * PRD 6.4 第一级命中检测：<20ms 本地词形还原 + 滑动窗口匹配（支持 2~5 词短语及变体）
 */
export function detectLocalChunkHits(text: string, candidates: ChunkCandidate[]): LocalChunkHit[] {
  const normInput = ` ${normalizeEnglish(text)} `;
  const inputTokens = lemmatizeTokens(text);
  const hits: LocalChunkHit[] = [];

  for (const candidate of candidates) {
    const forms = [candidate.canonicalForm, ...candidate.variants];
    let matchedText: string | null = null;

    // 1) 直接标准化子串匹配
    for (const form of forms) {
      const normForm = normalizeEnglish(form);
      if (normForm && normInput.includes(` ${normForm} `)) {
        matchedText = form;
        break;
      }
    }

    // 2) 词形还原 + 滑动窗口（覆盖 4 词及 2~5 词词块）
    if (!matchedText && inputTokens.length > 0) {
      for (const form of forms) {
        const formTokens = lemmatizeTokens(form);
        const winLen = formTokens.length;
        if (winLen === 0 || winLen > inputTokens.length) continue;

        for (let i = 0; i <= inputTokens.length - winLen; i++) {
          const slice = inputTokens.slice(i, i + winLen);
          if (tokensEqualWithWildcards(slice, formTokens)) {
            matchedText = slice.join(' ');
            break;
          }
        }
        if (matchedText) break;
      }
    }

    if (matchedText) {
      hits.push({
        chunkId: candidate.id,
        canonicalForm: candidate.canonicalForm,
        matchedText,
      });
    }
  }

  return hits;
}
