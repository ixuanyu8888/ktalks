import type { ApiPersonaType, ApiSpeakLevel } from './api';
import type { Circle } from './content';
import type { Profile } from './progress';

export const FRIEND_NAME_LABEL = '英文名或昵称';
export const FRIEND_NAME_PLACEHOLDER = '例如 Alex';
export const FRIEND_NAME_MAX_LENGTH = 24;
export const INTERESTS_LABEL = '日常兴趣（至少选 1 个，可多选）';
export const CUSTOM_INTEREST_PLACEHOLDER = '自定义兴趣（可填 1 个）';
export const CUSTOM_INTEREST_MAX_LENGTH = 20;

export const PRACTICE_DIRECTIONS: Array<{ id: ApiPersonaType; circle: Circle; label: string; desc: string }> = [
  { id: 'DAILY_DOMESTIC', circle: 'SOCIAL', label: '日常聊天', desc: '和好友聊兴趣、日常见闻和生活近况' },
  { id: 'GENERAL_WORK', circle: 'TRADE', label: '通用职场', desc: '练习开会、团队协作和同步工作进度' },
  { id: 'ABROAD_PREP', circle: 'LIFE', label: '出国生活与旅行', desc: '练习机场、酒店、餐厅和租房等常见对话' },
  { id: 'TRADE_GLOBAL', circle: 'TRADE', label: '外贸出海', desc: '练习报价、交期和海外客户沟通' },
];

export const INTEREST_PRESETS = [
  '咖啡奶茶', '美食', '旅行', '追剧电影', '运动健身',
  'AI科技', '音乐播客', '读书', '养宠', '摄影穿搭',
];
export const SPEAK_LEVEL_OPTIONS: Array<{
  id: Profile['level'];
  apiValue: ApiSpeakLevel;
  bars: 1 | 2 | 3;
  title: string;
  short: string;
  badge?: string;
  desc: string;
  chips: string[];
  previewRate: string;
  previewAssist: string;
}> = [
  {
    id: 'zero',
    apiValue: 'ZERO',
    bars: 1,
    title: '几乎零开口 · 先照着念',
    short: '几乎零开口',
    desc: '很久没开口，希望慢速领读、随时看参考',
    chips: ['0.88x 慢速', '全程双语', '默认开参考'],
    previewRate: '0.88x 慢速',
    previewAssist: '全程双语 · 默认展开参考句',
  },
  {
    id: 'stuck',
    apiValue: 'STUCK',
    bars: 2,
    title: '听得懂 · 一开口就卡壳',
    short: '开口容易卡壳',
    badge: '最多人选',
    desc: '心里有词连不成句，需要一点起手提示',
    chips: ['1.0x 标准', '首聊双语', '起手短语'],
    previewRate: '1.0x 标准',
    previewAssist: '首聊双语 · 提供起手短语',
  },
  {
    id: 'stiff',
    apiValue: 'STIFF',
    bars: 3,
    title: '能简单聊 · 想更地道',
    short: '想说得更地道',
    desc: '摆脱中式直译感，换成母语者自然表达',
    chips: ['1.0x 原生', '进阶句型', 'Eva 深润色'],
    previewRate: '1.0x 原生',
    previewAssist: '进阶提示 · Eva 深度润色',
  },
];
