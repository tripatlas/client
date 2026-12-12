/**
 * 会话状态（zustand）。
 * ---------------------------------------------------------------
 * 只保存**会话**与**当前用户**；业务数据一律走 React Query + 仓储层。
 * 持久化落在 `localStorage`（WebView 默认持久化），便于冷启动恢复。
 */
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import type { SessionUser } from '../api/types';
import { storage } from '../platform/storage';

/** 会话状态。 */
export interface SessionState {
  /** Bearer 令牌；本地模式使用合成令牌。 */
  token: string | null;
  /** 当前用户。 */
  user: SessionUser | null;
  /** 登录成功。 */
  signIn: (token: string, user: SessionUser) => void;
  /** 退出登录。 */
  signOut: () => void;
}

/** 会话存储键。 */
export const SESSION_STORAGE_KEY = 'tripatlas.session';

/**
 * 登出清理钩子。
 *
 * 【为什么用注册制而不是直接 import 数据库】会话是纯状态层，不该依赖 Dexie；
 * 而「登出后必须清掉上一个账号的本地缓存」是**安全要求**（否则同一台设备
 * 换账号后，前一个账号打开过的账单仍留在 IndexedDB 里可读）。
 * 注册制让清理逻辑留在数据层，状态层只负责在正确时机触发。
 */
export type SignOutHook = () => void | Promise<void>;

const signOutHooks = new Set<SignOutHook>();

/**
 * 注册登出清理钩子。
 *
 * @param hook 钩子函数
 * @returns 取消注册函数
 */
export function onSignOut(hook: SignOutHook): () => void {
  signOutHooks.add(hook);
  return () => {
    signOutHooks.delete(hook);
  };
}

/** 会话 store。 */
export const useSessionStore = create<SessionState>()(
  persist(
    (set) => ({
      token: null,
      user: null,
      signIn: (token, user) => set({ token, user }),
      signOut: () => {
        set({ token: null, user: null });
        // 清理是「尽力而为」：钩子失败不应阻塞登出（登出本身必须总能成功）
        for (const hook of signOutHooks) {
          try {
            void hook();
          } catch {
            // 忽略：清理失败最多是缓存多留一会儿，不影响登出语义
          }
        }
      },
    }),
    {
      name: SESSION_STORAGE_KEY,
      storage: createJSONStorage(() => ({
        getItem: (name: string) => storage.getItem(name),
        setItem: (name: string, value: string) => storage.setItem(name, value),
        removeItem: (name: string) => storage.removeItem(name),
      })),
    },
  ),
);

/** 读取当前令牌（非 React 环境可用）。 */
export function getSessionToken(): string | null {
  return useSessionStore.getState().token;
}

/** 读取当前用户 id（非 React 环境可用；未登录返回 null）。 */
export function getSessionUserId(): string | null {
  return useSessionStore.getState().user?.id ?? null;
}
