/**
 * 轻量格式化工具（**只做展示与输入解析，不做业务计算**）。
 *
 * `parseYuanToCents` 来自 `@tripatlas/shared/format`；`formatTimestamp` 委托共享包
 * `formatDateTime`（仅在此保留 `undefined → '—'` 兜底，共享包签名只接受 string）。
 * `formatRelative` 是**本地变体**：共享包用 `Math.round`、这里用 `Math.floor`
 * （90 秒 → 「1 分钟前」而非「2 分钟前」），行为不同故未合并 —— 收敛前需先统一取整口径。
 * ---------------------------------------------------------------
 * 金额的**格式化**一律走 `@tripatlas/shared/money` 的 `formatCents`；
 * 本文件只处理日期、文本转义，以及「用户输入的元 → 分」这种纯字符串解析
 * （不涉及分摊/结算，那属于共享包）。
 */

import { formatDateTime } from '@tripatlas/shared/format';
export { parseYuanToCents } from '@tripatlas/shared/format';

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
 * 把 ISO 时间戳显示为 `YYYY-MM-DD HH:mm`（委托共享包 `formatDateTime`）。
 * 仅在此保留 `undefined → '—'` 兜底：共享包签名只接受 string。
 *
 * @param value ISO 时间戳
 */
export function formatTimestamp(value: string | undefined): string {
  if (!value) return '—';
  return formatDateTime(value);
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
