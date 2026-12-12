/**
 * 新建计划页测试。
 * ---------------------------------------------------------------
 * 【要证明的事】产品不预置任何演示数据，用户必须能**自己建出第一个计划**：
 * 空表单 → 填名称 → 提交 → 计划落库（行程内容为空）→ 直接进入该计划。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';

import { routes } from '../router';
import { localDb } from '../db/local';
import { useSessionStore } from '../state/sessionStore';

/** 渲染整张路由表（hash 路由在测试里用 memory router 代替）。 */
function renderAt(path: string): ReturnType<typeof createMemoryRouter> {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(async () => {
  await localDb.open();
  await Promise.all(localDb.tables.map((table) => table.clear()));
  useSessionStore.setState({
    token: 'local-session:me@example.com',
    user: { id: 'local-user-owner', display_name: '本机用户', platform_role: 'user' },
  });
});

describe('新建计划页', () => {
  it('只填名称就能建出第一个计划，随后进入「补充资料」页', async () => {
    expect(await localDb.plans.count()).toBe(0);

    const router = renderAt('/plans/new');
    const nameInput = await screen.findByTestId('new-plan-name');

    fireEvent.change(nameInput, { target: { value: '我的第一段旅程' } });
    fireEvent.click(screen.getByTestId('new-plan-submit'));

    // 建完直接去补资料（这一步可以跳过）
    await waitFor(() => {
      expect(router.state.location.pathname).toMatch(/^\/plans\/.+\/profile$/);
    });

    const rows = await localDb.plans.toArray();
    expect(rows).toHaveLength(1);
    const plan = rows[0]!;
    expect(plan.name).toBe('我的第一段旅程');
    // 只填名称时基础资料为空（不编造出发地 / 日期 / 人数）
    expect(plan.origin).toBe('');
    expect(plan.destinations).toEqual([]);
    // 行程内容为空：不预置任何地点 / 行程日 / 预算
    expect(plan.itinerary.days).toEqual([]);
    expect(plan.itinerary.places).toEqual([]);
    expect(plan.itinerary.budget_items).toEqual([]);

    // owner 成员同步建好
    const members = await localDb.members.toArray();
    expect(members).toHaveLength(1);
    expect(members[0]?.member.role).toBe('owner');
  });

  it('名称为空时给出提示且不落库', async () => {
    renderAt('/plans/new');
    await screen.findByTestId('new-plan-name');

    fireEvent.click(screen.getByTestId('new-plan-submit'));

    await waitFor(() => expect(screen.getByTestId('new-plan-error').textContent).toContain('名称'));
    expect(await localDb.plans.count()).toBe(0);
  });
});
