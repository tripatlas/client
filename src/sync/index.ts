/**
 * 同步模块的应用装配（单例出口）。
 * ---------------------------------------------------------------
 * 页面只从这里拿引擎，不自己 new —— 否则每次渲染都会多出一个队列消费者，
 * 出现「同一批变更被两个引擎同时取出」的竞态。
 *
 * 【账号隔离】引擎必须知道「现在是谁在同步」：
 * - `getOwnerUserId` 供引擎过滤队列、分区游标；
 * - 登出时清掉本地账单缓存（队列**不清**，那是尚未同步的用户数据，
 *   但会因归属不符而被挂起，等本人重新登录再继续）。
 */
import { ApiClient } from '../api/client';
import { isRemoteMode } from '../config/env';
import { localDb, type TripAtlasLocalDb } from '../db/local';
import { getSessionToken, getSessionUserId, onSignOut } from '../state/sessionStore';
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
        getOwnerUserId: getSessionUserId,
      }),
  );
}

/**
 * 清空本地账单缓存（**只清缓存，不清队列**）。
 *
 * 缓存是服务端数据的可重建副本，清掉不丢信息；队列里是尚未上传的用户输入，
 * 清掉就真丢了 —— 因此两者必须区别对待。
 *
 */
export async function clearExpenseCache(db: TripAtlasLocalDb = localDb): Promise<void> {
  try {
    await db.expenses.clear();
  } catch {
    // IndexedDB 不可用（隐私模式等）时无需清理
  }
}

/**
 * 注册本地数据的账号生命周期钩子。
 *
 * 在应用启动时调用一次（见 `main.tsx`）。
 *
 * @returns 取消注册函数
 */
export function registerLocalDataHooks(): () => void {
  return onSignOut(async () => {
    await clearExpenseCache();
  });
}

export { isRemoteMode };
