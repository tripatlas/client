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

/** 会话 store。 */
export const useSessionStore = create<SessionState>()(
  persist(
    (set) => ({
      token: null,
      user: null,
      signIn: (token, user) => set({ token, user }),
      signOut: () => set({ token: null, user: null }),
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
