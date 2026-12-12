/**
 * 应用根组件（Providers）。
 * ---------------------------------------------------------------
 * - React Query：服务端状态（计划 / 行程 / 账单 / 成员 / 分享）；
 * - React Router：hash 路由（WebView 兼容）；
 * - ErrorBoundary：单页异常不拖垮整个 App。
 */
import { useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router-dom';

import { ErrorBoundary } from './components/ErrorBoundary';
import { createAppRouter } from './router';
import { queryClient } from './state/queryClient';

/** 兼容旧引用：查询客户端已迁到 `state/queryClient.ts`（避免循环依赖）。 */
export { queryClient };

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
