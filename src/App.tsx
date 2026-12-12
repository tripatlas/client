/**
 * 应用根组件（Providers）。
 * ---------------------------------------------------------------
 * - React Query：服务端状态（计划 / 行程 / 账单 / 成员 / 分享）；
 * - React Router：hash 路由（WebView 兼容）；
 * - ErrorBoundary：单页异常不拖垮整个 App。
 */
import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router-dom';

import { ErrorBoundary } from './components/ErrorBoundary';
import { createAppRouter } from './router';

/** React Query 客户端（单例）。 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

/** 应用根组件。 */
export function App(): JSX.Element {
  const [router] = useState(() => createAppRouter());

  return (
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary>
        <RouterProvider router={router} />
      </ErrorBoundary>
    </QueryClientProvider>
  );
}
