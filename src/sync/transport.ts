/**
 * HTTP 传输层 —— 把 `ApiClient` 适配成引擎要的 {@link SyncTransport}。
 * ---------------------------------------------------------------
 * 【为什么要这一层适配】引擎只关心「推一批 / 拉一次」两件事，
 * 不该知道鉴权、超时、错误码怎么来的。适配层把两者解耦后，
 * 测试里可以直接塞一个假 transport，不必起 HTTP。
 */
import type { ApiClient } from '../api/client';
import type { SyncTransport } from './engine';

/**
 * 用真实 API 客户端构造传输层。
 *
 * @param client API 客户端（令牌由它自己从会话里取）
 * @returns 传输层
 */
export function createHttpTransport(client: ApiClient): SyncTransport {
  return {
    pushSync: (mutations) => client.pushSync(mutations),
    pullSync: (since, planId) => client.pullSync(since, planId),
  };
}
