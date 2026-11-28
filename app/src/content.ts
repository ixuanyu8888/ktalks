import type { ApiCircle, ApiFriend } from './api';

export type Circle = ApiCircle;
export type Friend = ApiFriend;

export const circles = [
  { id: 'TRADE', filter: '职场外贸', name: '职场与外贸实战', desc: '客户报价、交期协商、物流与商务邮件' },
  { id: 'LIFE', filter: '日常生活', name: '海外生活与出行', desc: '租房报修、机场酒店、咖啡点单与出行' },
  { id: 'SOCIAL', filter: '心动社交', name: '日常轻松社交', desc: '异国好友寒暄、展览咖啡与自然深聊' },
] as const;
