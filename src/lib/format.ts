/**
 * 轻量格式化工具（**只做展示与输入解析，不做业务计算**）。
 * ---------------------------------------------------------------
 * 金额的**格式化**一律走 `@tripatlas/shared/money` 的 `formatCents`；
 * 本文件只处理日期、文本转义，以及「用户输入的元 → 分」这种纯字符串解析
 * （不涉及分摊/结算，那属于共享包）。
 */

/** HTML 转义（渲染地图占位等自造片段时使用）。 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 把 `YYYY-MM-DD` 显示为 `M 月 D 日`。
 *
 * @param date 日期字符串（可为空）
 */
export function formatDate(date: string | undefined): string {
  if (!date) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!match) return date;
  return `${Number(match[2])} 月 ${Number(match[3])} 日`;
}

/**
 * 把用户输入的「元」解析成「分」。
 *
 * 【为什么不用 `Number(text) * 100`】`0.29 * 100 = 28.999999999999996`，
 * `Math.round` 能救回来，但 `1.005 * 100` 这类值会因二进制表示漂移。
 * 这里直接做**字符串级**拆分：整数部分 × 100 + 小数部分补零，
 * 全程整数运算，不经过浮点。
 *
 * @param text 用户输入（如 `"12"` / `"12.5"` / `"12.50"`）
 * @returns 分（安全整数）；格式非法时返回 null
 */
export function parseYuanToCents(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const [yuanPart, centPart = ''] = trimmed.split('.');
  const yuan = Number(yuanPart);
  const cents = Number(centPart.padEnd(2, '0'));
  if (!Number.isSafeInteger(yuan) || !Number.isSafeInteger(cents)) return null;
  const total = yuan * 100 + cents;
  // 金额必须是安全整数 —— 超过就拒绝，不静默丢精度
  return Number.isSafeInteger(total) ? total : null;
}

/**
 * 把 ISO 时间戳显示为 `YYYY-MM-DD HH:mm`。
 *
 * @param value ISO 时间戳
 */
export function formatTimestamp(value: string | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * 人类可读的相对时间。
 *
 * @param value ISO 时间戳
 */
export function formatRelative(value: string | undefined): string {
  if (!value) return '—';
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return value;
  const diff = Date.now() - time;
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return '刚刚';
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 30 * day) return `${Math.floor(diff / day)} 天前`;
  return formatTimestamp(value);
}
