/**
 * 同步状态 Hook（供顶栏徽标与手动重试使用）。
 * ---------------------------------------------------------------
 * 触发同步的四个时机（与「同步队列可视化 + 手动重试入口」的产品要求一致）：
 * 1. 组件挂载（App 启动 / 进入页面）；
 * 2. 浏览器 `online` 事件（断网恢复）；
 * 3. 定时器（默认 30s）—— WebView 没有可靠后台，只能前台轮询；
 * 4. 用户手动点「重试」。
 *
 * 【本地模式】直接返回空状态，不注册任何监听、不发任何请求。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { useConnection } from '../state/useConnection';
import { getAppSyncEngine } from './index';
import type { SyncEngine } from './engine';
import { EMPTY_SYNC_STATUS, type SyncStatus } from './types';

/** 前台轮询间隔（毫秒）。 */
export const SYNC_POLL_INTERVAL_MS = 30_000;

/** Hook 返回值。 */
export interface SyncStatusView extends SyncStatus {
  /** 当前是否处于远端模式（本地模式下徽标不显示）。 */
  enabled: boolean;
  /** 手动重试（重置 failed/conflict 后立刻 flush）。 */
  retry: () => Promise<void>;
  /** 主动刷新一次状态（不触发推送）。 */
  refresh: () => void;
}

/**
 * 订阅同步状态。
 *
 * @returns 状态 + 操作
 */
export function useSyncStatus(): SyncStatusView {
  const connection = useConnection();
  // 订阅连接变化：用户从本地模式切到服务端（或反之）时，
  // 徽标与轮询必须跟着启停，否则「已连接」了却永远不推送。
  const enabled = connection.mode === 'remote';
  const [status, setStatus] = useState<SyncStatus>(EMPTY_SYNC_STATUS);
  const engineRef = useRef<SyncEngine | null>(null);

  useEffect(() => {
    if (!enabled) return;

    const engine = getAppSyncEngine();
    engineRef.current = engine;
    let cancelled = false;

    const unsubscribe = engine.subscribe((next) => {
      if (!cancelled) setStatus(next);
    });

    void engine.getStatus().then((next) => {
      if (!cancelled) setStatus(next);
    });

    // 启动即尝试推一次：上次退出时队列里可能还压着条目
    void engine.flush();

    const onOnline = (): void => {
      void engine.flush();
    };
    window.addEventListener('online', onOnline);

    const timer = window.setInterval(() => {
      void engine.flush();
    }, SYNC_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      unsubscribe();
      window.removeEventListener('online', onOnline);
      window.clearInterval(timer);
      engineRef.current = null;
    };
  }, [enabled]);

  const retry = useCallback(async (): Promise<void> => {
    if (!enabled) return;
    const engine = engineRef.current ?? getAppSyncEngine();
    await engine.retryAll();
    setStatus(await engine.getStatus());
  }, [enabled]);

  const refresh = useCallback((): void => {
    if (!enabled) return;
    const engine = engineRef.current ?? getAppSyncEngine();
    void engine.getStatus().then(setStatus);
  }, [enabled]);

  return { ...status, enabled, retry, refresh };
}
