/**
 * 统一存储（同步接口）。
 * ---------------------------------------------------------------
 * 浏览器 / WebView 走 `localStorage`（WebView 默认持久化）；
 * 没有 `localStorage` 时（如 SSR / 隐私模式）退化为内存 Map。
 *
 * 原生偏好（`@capacitor/preferences`）是**异步**的，只用于非关键增强场景，
 * 见 `src/platform/capacitor.ts`。
 */

/** 内存兜底存储。 */
const memoryStore = new Map<string, string>();

/** 是否可用 localStorage。 */
function hasLocalStorage(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    const probe = '__tripatlas_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

/** 同步存储门面。 */
export const storage = {
  /** 读取。 */
  getItem(key: string): string | null {
    if (hasLocalStorage()) return window.localStorage.getItem(key);
    return memoryStore.has(key) ? (memoryStore.get(key) as string) : null;
  },
  /** 写入。 */
  setItem(key: string, value: string): void {
    if (hasLocalStorage()) {
      window.localStorage.setItem(key, value);
      return;
    }
    memoryStore.set(key, value);
  },
  /** 删除。 */
  removeItem(key: string): void {
    if (hasLocalStorage()) {
      window.localStorage.removeItem(key);
      return;
    }
    memoryStore.delete(key);
  },
  /** JSON 读取。 */
  getJson<T>(key: string, fallback: T): T {
    const raw = storage.getItem(key);
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  },
  /** JSON 写入。 */
  setJson(key: string, value: unknown): void {
    storage.setItem(key, JSON.stringify(value));
  },
};
