/**
 * 路由表测试。
 * ---------------------------------------------------------------
 * 路由表必须与平台仓的 Web 端**同构**：
 * 路径、页面、参数名完全一致；客户端只是把导航实现换成 hash 路由。
 */
import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';

import { routes } from '../router';
import { useSessionStore } from '../state/sessionStore';

/** 把路由表拍平成 "路径 → 组件" 便于断言。 */
function collectPaths(items: typeof routes, prefix = ''): string[] {
  const result: string[] = [];
  for (const route of items) {
    const path = route.path ?? '';
    const base = prefix.replace(/\/+$/, '');
    const full = path.startsWith('/') ? path : `${base}/${path}`;
    result.push(full || '/');
    if (route.children) result.push(...collectPaths(route.children, full));
  }
  return result;
}

describe('路由表', () => {
  it('包含约定的全部路径', () => {
    const paths = collectPaths(routes);
    for (const expected of [
      '/login',
      '/plans',
      '/plans/new',
      '/plans/:planId',
      '/plans/:planId/itinerary',
      '/plans/:planId/expenses',
      '/plans/:planId/team',
      '/plans/:planId/import',
      '/s/:token',
    ]) {
      expect(paths).toContain(expected);
    }
  });

  it('包含 404 兜底路由', () => {
    expect(routes.some((route) => route.path === '*')).toBe(true);
  });

  it('未登录访问受保护页面会被送到登录页', async () => {
    useSessionStore.setState({ token: null, user: null });
    const router = createMemoryRouter(routes, { initialEntries: ['/plans'] });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('邮箱')).toBeTruthy();
    });
    expect(router.state.location.pathname).toBe('/login');
  });
});
