const CITY_TIMEZONES: Record<string, string> = {
  洛杉矶: 'America/Los_Angeles',
  旧金山: 'America/Los_Angeles',
  西雅图: 'America/Los_Angeles',
  圣地亚哥: 'America/Los_Angeles',
  波特兰: 'America/Los_Angeles',
  拉斯维加斯: 'America/Los_Angeles',
  丹佛: 'America/Denver',
  芝加哥: 'America/Chicago',
  休斯顿: 'America/Chicago',
  奥斯汀: 'America/Chicago',
  纽约: 'America/New_York',
  波士顿: 'America/New_York',
  迈阿密: 'America/New_York',
  伦敦: 'Europe/London',
  曼彻斯特: 'Europe/London',
  爱丁堡: 'Europe/London',
  牛津: 'Europe/London',
  拉各斯: 'Africa/Lagos',
  迪拜: 'Asia/Dubai',
  香港: 'Asia/Hong_Kong',
};

/** 格式化海外好友所在城市的当前当地时间（如「洛杉矶 21:15」） */
export function formatFriendCityTime(city?: string | null, nowMs = Date.now()): string | null {
  if (!city) return null;
  const timeZone = CITY_TIMEZONES[city];
  if (!timeZone) return city;
  try {
    const clock = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(nowMs));
    return `${city} ${clock}`;
  } catch {
    return city;
  }
}

/** 格式化对话列表的真实相对时间（刚刚 / X 分钟前 / HH:mm / 昨天 / M/D） */
export function formatRelativeChatTime(iso?: string | null, nowMs = Date.now()): string | undefined {
  if (!iso) return undefined;
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts) || ts <= 0) return undefined;
  const diffMs = Math.max(0, nowMs - ts);
  if (diffMs < 2 * 60 * 1000) return '刚刚';
  if (diffMs < 60 * 60 * 1000) return `${Math.floor(diffMs / 60_000)} 分钟前`;
  const d = new Date(ts);
  const now = new Date(nowMs);
  if (d.toDateString() === now.toDateString()) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  const yesterday = new Date(nowMs - 24 * 3600 * 1000);
  if (d.toDateString() === yesterday.toDateString()) return '昨天';
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** 格式化聊天消息流中的时间分割线（HH:mm / 昨天 HH:mm / M月D日 HH:mm） */
export function formatChatDividerTime(iso?: string | null, nowMs = Date.now()): string | null {
  if (!iso) return null;
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts) || ts <= 0) return null;
  const d = new Date(ts);
  const now = new Date(nowMs);
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === now.toDateString()) return hhmm;
  const yesterday = new Date(nowMs - 24 * 3600 * 1000);
  if (d.toDateString() === yesterday.toDateString()) return `昨天 ${hhmm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hhmm}`;
}

/** 格式化秒数为 mm:ss */
export function formatClockSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
