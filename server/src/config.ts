import 'dotenv/config';

export type AiMode = 'live' | 'mock';

const arkApiKey = (process.env.VOLC_ARK_API_KEY ?? '').trim();
const arkModelId = (process.env.VOLC_ARK_MODEL_ID ?? '').trim();
const arkBaseUrl = (process.env.VOLC_ARK_BASE_URL ?? 'https://ark.cn-beijing.volces.com/api/v3').trim().replace(/\/+$/, '');
const deepseekApiKey = (process.env.DEEPSEEK_API_KEY ?? '').trim();
const deepseekBaseUrl = (process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com').trim().replace(/\/+$/, '');
const useDeepSeekAsChatBrain = (!arkApiKey || !arkModelId) && Boolean(deepseekApiKey);

/** 读取 .env 配置，并检查哪些平台密钥还没填 */
export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: process.env.DATABASE_URL ?? '',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  volcSpeech: {
    appId: (process.env.VOLC_SPEECH_APP_ID ?? '').trim(),
    accessToken: (process.env.VOLC_SPEECH_ACCESS_TOKEN ?? '').trim(),
    ttsCluster: (process.env.VOLC_TTS_CLUSTER ?? 'volcano_tts').trim(),
    asrResourceId: process.env.VOLC_ASR_RESOURCE_ID?.trim() || 'volc.bigasr.auc_turbo',
    defaultVoice: (process.env.VOLC_TTS_DEFAULT_VOICE ?? 'BV001_streaming').trim(),
  },
  qwenRealtime: {
    apiKey: (process.env.DASHSCOPE_API_KEY ?? '').trim(),
    workspaceId: (process.env.DASHSCOPE_WORKSPACE_ID ?? '').trim(),
    region: (process.env.DASHSCOPE_REGION || 'cn-beijing').trim(),
  },
  volcArk: {
    apiKey: useDeepSeekAsChatBrain ? deepseekApiKey : arkApiKey,
    modelId: useDeepSeekAsChatBrain ? 'deepseek-chat' : arkModelId,
    baseUrl: useDeepSeekAsChatBrain
      ? (deepseekBaseUrl.endsWith('/v1') ? deepseekBaseUrl : `${deepseekBaseUrl}/v1`)
      : arkBaseUrl,
  },
  deepseek: {
    apiKey: deepseekApiKey,
    model: (process.env.DEEPSEEK_MODEL ?? 'deepseek-reasoner').trim(),
    baseUrl: deepseekBaseUrl,
  },
  auth: {
    tokenSecret: (process.env.AUTH_TOKEN_SECRET ?? '').trim() || 'ktalk-dev-hmac-secret-v1',
    allowLegacyUserIdHeader: process.env.AUTH_ALLOW_LEGACY_USER_ID !== 'false',
    enforceDailyQuota: process.env.ENFORCE_DAILY_QUOTA !== 'false',
  },
  content: {
    genModel: (process.env.CONTENT_GEN_MODEL ?? 'deepseek-chat').trim(),
    cronEnabled: process.env.CONTENT_CRON_ENABLED !== 'false',
    cronHourCN: Math.min(23, Math.max(0, Number(process.env.CONTENT_CRON_HOUR ?? 3) || 3)),
    dailyReadingSize: Math.max(1, Math.min(10, Number(process.env.CONTENT_DAILY_READING_SIZE ?? 3) || 3)),
    dailyReadingMaxSize: Math.max(3, Math.min(12, Number(process.env.CONTENT_DAILY_READING_MAX_SIZE ?? 9) || 9)),
    dailyFreshReadings: Math.max(0, Math.min(5, Number(process.env.CONTENT_DAILY_FRESH_READINGS ?? 1) || 1)),
    readingWaterline: Math.max(3, Number(process.env.CONTENT_READING_WATERLINE ?? 12) || 12),
    chunkWaterline: Math.max(12, Number(process.env.CONTENT_CHUNK_WATERLINE ?? 24) || 24),
    autoPublish: process.env.CONTENT_AUTO_PUBLISH !== 'false',
    pregenAudio: process.env.CONTENT_CRON_PREGEN_AUDIO !== 'false',
    audioCdnBaseUrl: (process.env.AUDIO_CDN_BASE_URL ?? '').trim().replace(/\/+$/, ''),
    adminToken: (process.env.ADMIN_TOKEN ?? '').trim(),
    rssFeeds: (process.env.CONTENT_RSS_FEEDS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  },
};

export function keyStatus() {
  return {
    火山语音_AppID: !!config.volcSpeech.appId,
    火山语音_AccessToken: !!config.volcSpeech.accessToken,
    阿里云百炼_APIKey: !!config.qwenRealtime.apiKey,
    阿里云百炼_WorkspaceID: !!config.qwenRealtime.workspaceId,
    火山方舟_APIKey: !!config.volcArk.apiKey,
    火山方舟_模型ID: !!config.volcArk.modelId,
    对话大脑_路由: config.volcArk.apiKey && config.volcArk.modelId ? config.volcArk.modelId : 'mock',
    DeepSeek_APIKey: !!config.deepseek.apiKey,
  };
}

export function qwenRealtimeReady(): boolean {
  const { apiKey, workspaceId, region } = config.qwenRealtime;
  return Boolean(apiKey) && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(workspaceId)
    && (region === 'cn-beijing' || region === 'ap-southeast-1');
}

export function aiModeStatus(): {
  asr: AiMode;
  tts: AiMode;
  doubao: AiMode;
  deepseek: AiMode;
} {
  const speechReady = Boolean(config.volcSpeech.appId && config.volcSpeech.accessToken);
  const doubaoReady = Boolean(config.volcArk.apiKey && config.volcArk.modelId);
  const deepseekReady = Boolean(config.deepseek.apiKey);
  return {
    asr: speechReady ? 'live' : 'mock',
    tts: qwenRealtimeReady() ? 'live' : 'mock',
    doubao: doubaoReady ? 'live' : 'mock',
    deepseek: deepseekReady ? 'live' : 'mock',
  };
}
