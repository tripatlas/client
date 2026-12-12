/**
 * API base URL 的合法性校验（**构建期防误发**）。
 * ---------------------------------------------------------------
 * 规则（「生产 URL 校验」，防止把测试地址误发到生产）：
 *
 * | 值 | 判定 |
 * |---|---|
 * | 空 | 合法 → 本地模式（Dexie + 内置 fixture） |
 * | `https://…` | 合法（预发 / 生产） |
 * | `http://localhost:8080` 等本机地址 | 合法（开发 / 局域网联调） |
 * | `http://` + 非本机地址 | **非法** → 构建直接失败 |
 * | 非法 URL | **非法** → 构建直接失败 |
 *
 * 本模块被 `vite.config.ts` 复用，因此**不能**依赖任何运行时环境特性。
 */

/** 允许使用 http 的本地主机（开发 / 真机联调局域网）。 */
export const LOCAL_HOSTNAMES: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  '[::1]',
]);

/**
 * 校验 `VITE_API_BASE_URL`。
 *
 * @param value 环境变量原始值
 * @param strict 是否严格（build 为 true；dev 只告警）
 * @throws 当地址非法且 `strict` 为 true 时抛出
 */
export function assertApiBaseUrl(value: string | undefined, strict: boolean): void {
  const raw = (value ?? '').trim();
  if (raw === '') return;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(
      `[tripatlas-client] VITE_API_BASE_URL 不是合法 URL：${raw}（留空则使用本地模式）`,
    );
  }

  if (url.protocol === 'https:') return;

  if (url.protocol === 'http:' && LOCAL_HOSTNAMES.has(url.hostname)) return;

  const message =
    `[tripatlas-client] 拒绝使用非安全 API 地址：${raw}。` +
    '生产 / 预发必须使用 https://；http:// 仅允许 localhost / 127.0.0.1 等本机地址。';
  if (strict) throw new Error(message);
  console.warn(`[tripatlas-client] ${message}`);
}
