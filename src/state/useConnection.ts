/**
 * 连接状态的 React 订阅入口。
 * ---------------------------------------------------------------
 * 服务端地址是**运行时**可变状态（登录页 / 切换服务端），
 * 组件必须跟着重渲染 —— 否则顶栏徽标、同步开关会停在旧模式上。
 *
 * `getConnection()` 返回稳定的缓存对象，因此可以直接作为
 * `useSyncExternalStore` 的快照（否则每次渲染都会触发无限重渲染）。
 */
import { useSyncExternalStore } from 'react';

import { getConnection, subscribeConnection, type ConnectionConfig } from '../config/connection';

/**
 * 订阅当前连接配置。
 *
 * @returns 连接配置（本地模式 / 已连接服务端）
 */
export function useConnection(): ConnectionConfig {
  return useSyncExternalStore(subscribeConnection, getConnection, getConnection);
}
