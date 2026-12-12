/**
 * 同步模块的应用装配（单例出口）。
 * ---------------------------------------------------------------
 * 页面只从这里拿引擎，不自己 new —— 否则每次渲染都会多出一个队列消费者，
 * 出现「同一批变更被两个引擎同时取出」的竞态。
 */
import { ApiClient } from '../api/client';
import { isRemoteMode } from '../config/env';
import { localDb } from '../db/local';
import { getSessionToken } from '../state/sessionStore';
import { getSyncEngine, SyncEngine } from './engine';
import { createHttpTransport } from './transport';

/**
 * 取应用级同步引擎（单例）。
 *
 * 本地模式（未配置 `VITE_API_BASE_URL`）下也返回一个引擎实例，但调用方
 * （`useSyncStatus` / 仓储层）会用 {@link isRemoteMode} 短路，不会真的发请求。
 *
 * @returns 引擎实例
 */
export function getAppSyncEngine(): SyncEngine {
  return getSyncEngine(
    () =>
      new SyncEngine({
        db: localDb,
        transport: createHttpTransport(new ApiClient({ getToken: getSessionToken })),
      }),
  );
}

export { isRemoteMode };
