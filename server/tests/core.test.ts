import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { issueAuthToken, isSignedAuthToken, verifyAuthToken } from '../src/lib/auth.js';
import { startOfDayInTz } from '../src/lib/http.js';
import { computeNextIntervalDays, computeRetrievability, stepFsrs } from '../src/services/fsrs.js';
import { detectLocalChunkHits, isChineseDominant } from '../src/services/matcher.js';
import {
  INTEREST_PRESETS,
  INTEREST_TAXONOMY,
  extractPersonaPatchHeuristic,
  isForeignTradeOnlyChunk,
  isFriendAllowedForPersonaOutreach,
  pickPreferredTrackForUser,
  scoreChunkForPersona,
  scoreFriendForUser,
  scoreReadingForPersona,
  syncCircleAndPersona,
} from '../src/services/persona.js';
import { buildHalfScaffold, detectInlineUpgrade } from '../src/services/ai/doubao.js';

describe('auth tokens', () => {
  it('issues and verifies valid signed tokens and rejects tampering or expiry', () => {
    const token = issueAuthToken('usr_test_123', 3600);
    assert.equal(isSignedAuthToken(token), true);
    assert.equal(isSignedAuthToken('demo_user'), false);
    assert.equal(verifyAuthToken(token), 'usr_test_123');

    const [prefix, payload, sig] = token.split('.');
    const flippedSig = (sig[0] === 'a' ? 'b' : 'a') + sig.slice(1);
    assert.equal(verifyAuthToken(`${prefix}.${payload}.${flippedSig}`), null);

    const expired = issueAuthToken('usr_test_123', -10);
    assert.equal(verifyAuthToken(expired), null);
  });
});

describe('timezone day boundaries', () => {
  it('computes accurate local midnight in Asia/Shanghai and America/Los_Angeles', () => {
    const probe = new Date('2026-07-15T12:00:00Z');
    const cnStart = startOfDayInTz(probe, 'Asia/Shanghai');
    assert.equal(cnStart.toISOString(), '2026-07-14T16:00:00.000Z');

    // July uses PDT (-07:00) in America/Los_Angeles
    const laStart = startOfDayInTz(probe, 'America/Los_Angeles');
    assert.equal(laStart.toISOString(), '2026-07-15T07:00:00.000Z');
  });
});

describe('FSRS scheduling engine', () => {
  it('increases stability and interval on GOOD/EASY and decreases on AGAIN', () => {
    const first = stepFsrs({ difficultyD: 5, stabilityS: 0, hasHistory: false }, 'GOOD', 0);
    assert.equal(first.stabilityS, 2.5);
    assert.ok(first.intervalDays > 0);

    const stronger = stepFsrs(
      { difficultyD: first.difficultyD, stabilityS: first.stabilityS, hasHistory: true },
      'EASY',
      2,
    );
    assert.ok(stronger.stabilityS > first.stabilityS);
    assert.ok(computeNextIntervalDays(stronger.stabilityS) > first.intervalDays);

    const lapsed = stepFsrs(
      { difficultyD: stronger.difficultyD, stabilityS: stronger.stabilityS, hasHistory: true },
      'AGAIN',
      3,
    );
    assert.ok(lapsed.stabilityS < stronger.stabilityS);
    assert.ok(computeRetrievability(10, 5) < computeRetrievability(10, 0));
  });
});

describe('matcher & Chinese intercept', () => {
  it('detects Chinese-dominant text accurately', () => {
    assert.equal(isChineseDominant('明天交货可以吗').blocked, true);
    assert.equal(isChineseDominant('明天能不能 push back').blocked, true);
    assert.equal(isChineseDominant('Can we push back the schedule by two days?').blocked, false);
    assert.equal(isChineseDominant('Can we 明天 push back the schedule?').blocked, false);
  });

  it('matches canonical chunks, variants, irregular lemmas, and pronoun wildcards', () => {
    const candidates = [
      { id: 'c1', canonicalForm: 'catch up', variants: ['catch up soon'] },
      { id: 'c2', canonicalForm: 'cut you some slack', variants: [] },
      { id: 'c3', canonicalForm: 'push back', variants: ['push it back'] },
    ];
    const hits = detectLocalChunkHits(
      'Hey, I finally caught up on sleep, and please cut me some slack today!',
      candidates,
    );
    const hitIds = hits.map((h) => h.chunkId);
    assert.ok(hitIds.includes('c1'));
    assert.ok(hitIds.includes('c2'));
    assert.ok(!hitIds.includes('c3'));
  });
});

describe('persona unification & scene isolation', () => {
  it('gates proactive friend outreach strictly by personaType', () => {
    const casualSocial = { id: 'sam', kind: 'FRIEND' as const, circle: 'SOCIAL' as const, interactionMode: 'CASUAL' as const };
    const workCasual = { id: 'sophia', kind: 'FRIEND' as const, circle: 'TRADE' as const, interactionMode: 'CASUAL' as const };
    const tradeScenario = { id: 'marcus', kind: 'FRIEND' as const, circle: 'TRADE' as const, interactionMode: 'SCENARIO' as const };
    const lifeScenario = { id: 'megan', kind: 'FRIEND' as const, circle: 'LIFE' as const, interactionMode: 'SCENARIO' as const };
    const tempTrade = { id: 'kevin_temp', kind: 'TEMP' as const, circle: 'TRADE' as const, interactionMode: 'SCENARIO' as const };

    assert.equal(isFriendAllowedForPersonaOutreach(casualSocial, { personaType: 'DAILY_DOMESTIC', focusCircle: 'SOCIAL' }), true);
    assert.equal(isFriendAllowedForPersonaOutreach(tradeScenario, { personaType: 'DAILY_DOMESTIC', focusCircle: 'SOCIAL' }), false);
    assert.equal(isFriendAllowedForPersonaOutreach(lifeScenario, { personaType: 'DAILY_DOMESTIC', focusCircle: 'SOCIAL' }), false);

    assert.equal(isFriendAllowedForPersonaOutreach(workCasual, { personaType: 'GENERAL_WORK', focusCircle: 'TRADE' }), true);
    assert.equal(isFriendAllowedForPersonaOutreach(tradeScenario, { personaType: 'GENERAL_WORK', focusCircle: 'TRADE' }), false);

    assert.equal(isFriendAllowedForPersonaOutreach(lifeScenario, { personaType: 'ABROAD_PREP', focusCircle: 'LIFE' }), true);
    assert.equal(isFriendAllowedForPersonaOutreach(tradeScenario, { personaType: 'ABROAD_PREP', focusCircle: 'LIFE' }), false);

    assert.equal(isFriendAllowedForPersonaOutreach(tempTrade, { personaType: 'TRADE_GLOBAL', focusCircle: 'TRADE' }), true);
  });

  it('keeps personaType and focusCircle bidirectionally synchronized', () => {
    assert.deepEqual(
      syncCircleAndPersona({ personaType: 'GENERAL_WORK' }, { personaType: null, focusCircle: 'SOCIAL' }),
      { personaType: 'GENERAL_WORK', focusCircle: 'TRADE' },
    );
    assert.deepEqual(
      syncCircleAndPersona({ focusCircle: 'TRADE' }, { personaType: 'GENERAL_WORK', focusCircle: 'TRADE' }),
      { focusCircle: 'TRADE', personaType: 'GENERAL_WORK' },
    );
    assert.deepEqual(
      syncCircleAndPersona({ focusCircle: 'SOCIAL' }, { personaType: 'TRADE_GLOBAL', focusCircle: 'TRADE' }),
      { focusCircle: 'SOCIAL', personaType: 'DAILY_DOMESTIC' },
    );
    assert.deepEqual(
      syncCircleAndPersona({ focusCircle: 'LIFE' }, { personaType: 'DAILY_DOMESTIC', focusCircle: 'SOCIAL' }),
      { focusCircle: 'LIFE', personaType: 'ABROAD_PREP' },
    );
  });

  it('filters foreign-trade jargon for DAILY_DOMESTIC & GENERAL_WORK while boosting GENERAL_WORK chunks and tracks', () => {
    const freightChunk = {
      canonicalForm: 'cover the extra freight',
      zh: '承担额外运费',
      circle: 'TRADE' as const,
      domainTags: ['foreign_trade', 'logistics'],
      category: '外贸物流',
    };
    const workChunk = {
      canonicalForm: 'circle back',
      zh: '回头再聊 / 跟进',
      circle: 'TRADE' as const,
      domainTags: ['meeting', 'teamwork'],
      category: '通用职场',
    };

    assert.equal(isForeignTradeOnlyChunk(freightChunk), true);
    assert.ok(scoreChunkForPersona(freightChunk, { personaType: 'DAILY_DOMESTIC', focusCircle: 'SOCIAL', interests: [] }) < 0);
    assert.ok(scoreChunkForPersona(freightChunk, { personaType: 'GENERAL_WORK', focusCircle: 'TRADE', interests: [] }) < 0);
    assert.ok(scoreChunkForPersona(freightChunk, { personaType: 'TRADE_GLOBAL', focusCircle: 'TRADE', interests: [] }) > 0);
    assert.ok(scoreChunkForPersona(workChunk, { personaType: 'GENERAL_WORK', focusCircle: 'TRADE', interests: [] }) > 0);

    const tracks = [
      { id: 'trade', title: '交期协商与异常处理', circle: 'TRADE' as const, sortOrder: 1 },
      { id: 'office', title: '日常开会与进度对齐', circle: 'TRADE' as const, sortOrder: 7 },
      { id: 'hotel', title: '机场通关与酒店入住', circle: 'LIFE' as const, sortOrder: 3 },
      { id: 'social', title: '日常闲聊与破冰', circle: 'SOCIAL' as const, sortOrder: 5 },
    ];
    assert.equal(pickPreferredTrackForUser(tracks, { personaType: 'GENERAL_WORK', focusCircle: 'TRADE', interests: [] })?.id, 'office');
    assert.equal(pickPreferredTrackForUser(tracks, { personaType: 'TRADE_GLOBAL', focusCircle: 'TRADE', interests: [] })?.id, 'trade');
    assert.equal(pickPreferredTrackForUser(tracks, { personaType: 'ABROAD_PREP', focusCircle: 'LIFE', interests: [] })?.id, 'hotel');
    assert.equal(pickPreferredTrackForUser(tracks, { personaType: 'DAILY_DOMESTIC', focusCircle: 'SOCIAL', interests: [] })?.id, 'social');
  });

  it('covers all 10 preset interests in INTEREST_TAXONOMY and boosts intended readings/friends', () => {
    const taxonomyTags = new Set(INTEREST_TAXONOMY.map((e) => e.tag));
    for (const preset of INTEREST_PRESETS) {
      assert.equal(taxonomyTags.has(preset), true, `Missing taxonomy entry for ${preset}`);
    }

    const sam = {
      id: 'sam',
      kind: 'FRIEND' as const,
      roleLabel: '咖啡店店主',
      circle: 'SOCIAL' as const,
      interactionMode: 'CASUAL' as const,
      bio: '纽约精品咖啡馆，聊咖啡和美剧',
      topics: ['coffee', 'shows'],
      domainTags: ['coffee', 'entertainment'],
    };
    const ben = {
      id: 'ben',
      kind: 'FRIEND' as const,
      roleLabel: 'AI 产品工程师',
      circle: 'SOCIAL' as const,
      interactionMode: 'CASUAL' as const,
      bio: '旧金山做 AI 工具',
      topics: ['ai', 'tech'],
      domainTags: ['tech', 'productivity'],
    };

    assert.ok(
      scoreFriendForUser(sam, { personaType: 'DAILY_DOMESTIC', focusCircle: 'SOCIAL', interests: ['咖啡奶茶'] }) >
        scoreFriendForUser(ben, { personaType: 'DAILY_DOMESTIC', focusCircle: 'SOCIAL', interests: ['咖啡奶茶'] }),
    );
    assert.ok(
      scoreFriendForUser(ben, { personaType: 'DAILY_DOMESTIC', focusCircle: 'SOCIAL', interests: ['AI科技'] }) >
        scoreFriendForUser(sam, { personaType: 'DAILY_DOMESTIC', focusCircle: 'SOCIAL', interests: ['AI科技'] }),
    );

    const techReading = {
      category: '科技趋势',
      circle: 'TRADE' as const,
      enTitle: 'Why AI tools are changing daily software workflows',
      zhTitle: 'AI 工具如何改变日常软件工作流',
      chunks: [{ chunk: { domainTags: ['tech'] } }],
    };
    const freightReading = {
      category: '外贸实务',
      circle: 'TRADE' as const,
      enTitle: 'Handling container port freight delays',
      zhTitle: '如何应对港口集装箱货运延误',
      chunks: [{ chunk: { domainTags: ['logistics'] } }],
    };
    assert.ok(
      scoreReadingForPersona(techReading, { personaType: 'GENERAL_WORK', focusCircle: 'TRADE', interests: ['AI科技'] }) >
        scoreReadingForPersona(freightReading, { personaType: 'GENERAL_WORK', focusCircle: 'TRADE', interests: ['AI科技'] }),
    );
  });

  it('extracts name, persona, and interests heuristically without false-positive names', () => {
    const patch = extractPersonaPatchHeuristic('叫我 Alex，我在外企做产品设计，平时喜欢喝咖啡和健身');
    assert.ok(patch);
    assert.equal(patch.englishName, 'Alex');
    assert.equal(patch.personaType, 'GENERAL_WORK');
    assert.equal(patch.focusCircle, 'TRADE');
    assert.ok(patch.interests?.includes('咖啡奶茶'));
    assert.ok(patch.interests?.includes('运动健身'));

    const nonNamePatch = extractPersonaPatchHeuristic('Hi, I am Designer from Shanghai and I love coffee');
    assert.notEqual(nonNamePatch?.englishName?.toLowerCase(), 'designer');
  });
});

describe('doubao scaffolding & scenario-isolated inline upgrades', () => {
  it('builds bracketed half-scaffolds for phrases', () => {
    const scaffold = buildHalfScaffold('Could we push back the schedule by three days?', 'push back');
    assert.equal(scaffold, 'Could we + [push back] + ...?');
  });

  it('never leaks foreign-trade freight or quote wording into CASUAL / DAILY_DOMESTIC inline upgrades', async () => {
    const casualUpgrade = await detectInlineUpgrade({
      userText: 'I can pay the extra money for this coffee trip',
      circle: 'SOCIAL',
      interactionMode: 'CASUAL',
      userPersona: {
        personaType: 'DAILY_DOMESTIC',
        focusCircle: 'SOCIAL',
        interests: ['咖啡奶茶'],
      },
    });
    assert.ok(casualUpgrade);
    assert.equal(/freight|quote|batch/i.test(casualUpgrade.nativeSentence), false);

    const tradeUpgrade = await detectInlineUpgrade({
      userText: 'The price is too expensive for us',
      circle: 'TRADE',
      interactionMode: 'SCENARIO',
      userPersona: {
        personaType: 'TRADE_GLOBAL',
        focusCircle: 'TRADE',
        interests: [],
      },
    });
    assert.ok(tradeUpgrade);
    assert.match(tradeUpgrade.nativeSentence, /quote/i);
  });
});
