/**
 * 连接配置（**运行时**决定「连哪个服务端」或「不连服务端」）。
 * ---------------------------------------------------------------
 * 【为什么从构建期搬到运行时】
 * 旧方案用 `VITE_API_BASE_URL` 在**构建期**钉死服务端地址。它有三个硬伤：
 *
 * 1. **一个安装包只能连一个服务端**：自建 / 局域网 / 云端三种用法要打三个包；
 * 2. **`VITE_` 变量被静态内联进产物**，用户装完 App 无法修改；
 * 3. **本地体验要「先配环境变量才能跑」**，而本地模式本来不需要任何账号。
 *
 * 现在：地址在**登录页输入**，落 `localStorage`（WebView 持久化），
 * 留空 = 本地模式（Dexie 本地库，零账号、零网络；不预置任何数据）。
 *
 * 【安全口径】构建期不再有「生产 URL 校验」（没有构建期地址了），
 * 改为**输入时校验**：
 * - 只接受 `http(s)://`，拒绝 `javascript:` / `file:` 等；
 * - 地址里不允许带账号密码、`?`、`#`（这些会被拼进每个请求，等于注入）；
 * - `http://` + 非本机 / 非内网地址 → **允许但告警**（自建服务常常只有 http，
 *   直接拒绝会让「用自己的服务器」这条主路径不可用；风险由用户知情承担）。
 *
 * 【订阅】地址变化要让仓储单例、同步徽标、顶栏徽标同时换挡，
 * 因此这里维护一个版本号 + 监听器集合（`useConnection` 基于它做订阅）。
 */
import { storage } from '../platform/storage';

/** 连接配置的持久化键。 */
export const CONNECTION_STORAGE_KEY = 'tripatlas.connection';

/** 运行模式。 */
export type RuntimeMode = 'remote' | 'local';

/** 连接配置。 */
export interface ConnectionConfig {
  /** 当前模式。 */
  mode: RuntimeMode;
  /** 服务端 base URL（`mode = local` 时为空串）。 */
  base_url: string;
  /** 最后一次变更时间（ISO；默认配置为 null）。 */
  updated_at: string | null;
}

/** 默认（未配置）配置：本地模式。 */
const DEFAULT_CONNECTION: ConnectionConfig = {
  mode: 'local',
  base_url: '',
  updated_at: null,
};

/** 地址校验成功。 */
export interface ServerUrlAccepted {
  ok: true;
  /** 归一化后的地址（去尾斜杠、补协议）。 */
  url: string;
  /** 安全提示（无风险为 null）。 */
  warning: string | null;
}

/** 地址校验失败。 */
export interface ServerUrlRejected {
  ok: false;
  /** 人类可读的失败原因。 */
  error: string;
}

/** 地址校验结果。 */
export type ServerUrlCheck = ServerUrlAccepted | ServerUrlRejected;

/** 协议前缀（`http://` / `https://` 等）。 */
const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//i;

/** 允许使用明文 http 的本机主机名。 */
const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  '[::1]',
]);

/**
 * 判断是否为本机 / 内网地址（这些地址走 http 不算「明文暴露到公网」）。
 *
 * @param hostname URL 的 hostname
 * @returns 是否本机或内网
 */
export function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (LOOPBACK_HOSTNAMES.has(host) || LOOPBACK_HOSTNAMES.has(hostname.toLowerCase())) return true;
  // IPv4 私网 / 链路本地
  if (/^10\./.test(host)) return true;
  if (/^192\.168\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (/^169\.254\./.test(host)) return true;
  if (/^127\./.test(host)) return true;
  // mDNS / 常见本地别名
  if (host.endsWith('.local') || host.endsWith('.lan')) return true;
  if (host === 'host.docker.internal' || host === 'gateway.docker.internal') return true;
  return false;
}

/**
 * 归一化并校验用户输入的服务端地址。
 *
 * 接受的形式：
 * - `https://api.example.com`（原样）
 * - `192.168.1.10:8080` / `localhost:8080`（自动补 `http://`）
 * - `https://example.com/tripatlas`（允许反代子路径，保留 path）
 * - `https://example.com/api`（自动剥掉 `/api` 后缀，避免拼成 `/api/api/...`）
 *
 * @param raw 用户原始输入
 * @returns 校验结果
 */
export function normalizeServerUrl(raw: string): ServerUrlCheck {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { ok: false, error: '请输入服务端地址，例如 192.168.1.10:8080' };
  }
  if (/\s/.test(trimmed)) {
    return { ok: false, error: '地址里不能包含空格' };
  }

  const candidate = SCHEME_PATTERN.test(trimmed) ? trimmed : `http://${trimmed}`;

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return { ok: false, error: `地址格式不正确：${trimmed}` };
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, error: '只支持 http:// 或 https:// 开头的地址' };
  }
  if (url.hostname === '') {
    return { ok: false, error: '地址里缺少主机名' };
  }
  if (url.username !== '' || url.password !== '') {
    return { ok: false, error: '地址里不要带账号密码，登录时单独填写' };
  }
  if (url.search !== '' || url.hash !== '') {
    return { ok: false, error: '地址里不要带 ? 或 #，只填服务端根地址' };
  }

  // 保留反代子路径，去掉尾部斜杠（拼接口时统一由 ApiClient 补 `/api/...`）。
  // 同时剥掉用户常常一起粘进来的 `/api` 后缀 —— 否则请求会变成 `/api/api/...`。
  const path = url.pathname
    .replace(/\/+$/, '')
    .replace(/\/api$/i, '');
  const normalized = `${url.protocol}//${url.host}${path}`;

  const warning =
    url.protocol === 'http:' && !isPrivateHostname(url.hostname)
      ? '当前地址使用明文 http：账号密码与账单数据会在网络中明文传输，公网使用建议改用 https 以保护数据安全。'
      : null;

  return { ok: true, url: normalized, warning };
}

/* ── 持久化与订阅 ───────────────────────────────────────── */

/** 进程内缓存（保证 `getConnection()` 返回稳定引用，供 useSyncExternalStore 使用）。 */
let cached: ConnectionConfig | null = null;

/** 版本号：每次变更 +1，供仓储单例判断是否需要重建。 */
let revision = 0;

/** 监听器。 */
const listeners = new Set<() => void>();

/**
 * 从存储读取配置并做一次形状校验。
 *
 * 存储里的值可能来自旧版本或被手工改坏，任何非法形态一律退回本地模式 ——
 * 宁可让用户重新输入地址，也不要拿半截地址去发请求。
 *
 * @returns 连接配置
 */
function readFromStorage(): ConnectionConfig {
  const raw = storage.getJson<unknown>(CONNECTION_STORAGE_KEY, null);
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CONNECTION };
  const record = raw as Record<string, unknown>;
  const mode = record['mode'];
  const baseUrl = typeof record['base_url'] === 'string' ? record['base_url'] : '';
  const updatedAt = typeof record['updated_at'] === 'string' ? record['updated_at'] : null;

  if (mode === 'remote') {
    const checked = normalizeServerUrl(baseUrl);
    if (!checked.ok) return { ...DEFAULT_CONNECTION };
    return { mode: 'remote', base_url: checked.url, updated_at: updatedAt };
  }
  return { mode: 'local', base_url: '', updated_at: updatedAt };
}

/**
 * 读取当前连接配置（带进程内缓存）。
 *
 * @returns 连接配置
 */
export function getConnection(): ConnectionConfig {
  if (cached === null) cached = readFromStorage();
  return cached;
}

/**
 * 当前 API base URL（本地模式返回空串）。
 *
 * @returns base URL
 */
export function getApiBaseUrl(): string {
  const connection = getConnection();
  return connection.mode === 'remote' ? connection.base_url : '';
}

/** 当前是否为远端模式。 */
export function isRemoteMode(): boolean {
  return getApiBaseUrl() !== '';
}

/** 当前运行模式。 */
export function getRuntimeMode(): RuntimeMode {
  return isRemoteMode() ? 'remote' : 'local';
}

/** 连接配置的版本号（每次变更递增）。 */
export function getConnectionRevision(): number {
  return revision;
}

/**
 * 当前连接的作用域标识（用于给同步游标分命名空间）。
 *
 * 【为什么需要】游标是「我在**这个服务端**上拉到哪了」。同一台设备先后连
 * 两个服务端时，共用一个游标会让第二个服务端的历史变更被静默跳过。
 *
 * @returns 作用域字符串（本地模式为 `local`）
 */
export function getConnectionScope(): string {
  const base = getApiBaseUrl();
  if (base === '') return 'local';
  try {
    const url = new URL(base);
    const path = url.pathname.replace(/\/+$/, '');
    return `${url.host}${path}`.replace(/[^a-zA-Z0-9.-]/g, '_');
  } catch {
    return 'unknown';
  }
}

/**
 * 订阅连接变化。
 *
 * @param listener 监听器
 * @returns 取消订阅函数
 */
export function subscribeConnection(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 写入配置（内部）。
 *
 * @param next 新配置
 */
function commit(next: ConnectionConfig): void {
  cached = next;
  revision += 1;
  storage.setJson(CONNECTION_STORAGE_KEY, next);
  for (const listener of listeners) listener();
}

/**
 * 连接到指定服务端。
 *
 * @param rawUrl 用户输入的服务端地址
 * @returns 归一化后的地址
 * @throws 地址非法时抛出（消息可直接展示给用户）
 */
export function setRemoteConnection(rawUrl: string): string {
  const checked = normalizeServerUrl(rawUrl);
  if (!checked.ok) throw new Error(checked.error);
  commit({ mode: 'remote', base_url: checked.url, updated_at: new Date().toISOString() });
  return checked.url;
}

/** 切换到本地模式（清空地址）。 */
export function setLocalConnection(): void {
  commit({ mode: 'local', base_url: '', updated_at: new Date().toISOString() });
}

/**
 * 重置进程内缓存（**仅测试用**）。
 *
 * 重新从存储读取，并广播一次变更，让订阅方拿到干净状态。
 */
export function resetConnectionForTests(): void {
  cached = null;
  revision += 1;
  for (const listener of listeners) listener();
}
