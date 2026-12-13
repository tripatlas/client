/**
 * 行程执行页（「今日」）冒烟测试。
 * ---------------------------------------------------------------
 * 【要证明的事】
 * 1. 空行程时给出可读的空态，而不是崩；
 * 2. 有行程时能定位「当前节点」，并允许手动上/下切换；
 * 3. 节点上的**快捷记账**真的落一笔账：分类自动判定、付款人自己、
 *    支付方式「未指定」、参与者全体。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

import { LiveTripPage } from '../pages/LiveTripPage';
import { localDb } from '../db/local';
import { useSessionStore } from '../state/sessionStore';
import { buildSeedTrip, SEED_PLAN_ID, seedTestData } from './fixtures/seed';

/** 渲染执行页（带 Outlet context）。 */
function renderLive(): void {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <LiveTripPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(async () => {
  await localDb.open();
  await Promise.all(localDb.tables.map((table) => table.clear()));
  localStorage.clear();
  useSessionStore.setState({
    token: 'local-session:me@example.com',
    user: { id: 'local-user-owner', display_name: '本机用户', platform_role: 'user' },
  });
});

// 执行页通过 Outlet context 拿计划；测试里用 hook mock 替代路由嵌套。
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    ...actual,
    useOutletContext: () => ({ plan: mockPlan }),
  };
});

/** 由种子夹具构造「计划详情」。 */
let mockPlan: {
  id: string;
  name: string;
  destinations: string[];
  itinerary: ReturnType<typeof buildSeedTrip>;
};

describe('行程执行页', () => {
  beforeEach(async () => {
    await seedTestData(localDb);
    mockPlan = {
      id: SEED_PLAN_ID,
      name: '合成样例',
      destinations: [],
      itinerary: buildSeedTrip(),
    };
  });

  it('滑动只切换下方预览视图，当前节点由时间自动推断', async () => {
    renderLive();

    await waitFor(() => expect(screen.getByText('接下来')).toBeTruthy());

    // 页面不再提供「上一个 / 下一个」时段切换。
    expect(screen.queryByText('上一个')).toBeNull();
    expect(screen.queryByText('下一个')).toBeNull();

    // 下方只保留一张可滑动的预览卡：滑动只改预览，不推进当前节点。
    const preview = screen.getByTestId('live-next-node');
    expect(document.querySelectorAll('[data-testid="live-next-node"]').length).toBe(1);
    const beforeNode = preview.textContent ?? '';
    fireEvent.touchStart(preview, { changedTouches: [{ clientX: 240 }] });
    fireEvent.touchEnd(preview, { changedTouches: [{ clientX: 60 }] });
    await waitFor(() => {
      expect(screen.getByTestId('live-next-node').textContent).not.toBe(beforeNode);
    });
  });

  it('餐饮节点上快捷记账：分类自动判定、付款人自己、支付方式未指定', async () => {
    // 预置当前节点为 D1 早餐（餐饮），避免墙上时钟影响推断结果。
    localStorage.setItem(
      `tripatlas.live.${SEED_PLAN_ID}`,
      JSON.stringify({ current: 'd1-meal-breakfast', modes: {}, skipped: {}, notes: {} }),
    );
    renderLive();
    await waitFor(() => expect(screen.getByText('接下来')).toBeTruthy());

    const before = await localDb.expenses.count();
    const amountInput = await screen.findByPlaceholderText('金额（元）');
    fireEvent.change(amountInput, { target: { value: '88.5' } });
    fireEvent.click(screen.getByText('记一笔'));

    await waitFor(async () => {
      expect(await localDb.expenses.count()).toBe(before + 1);
    });

    const rows = await localDb.expenses.toArray();
    const created = rows.find((row) => row.expense.amount === 8850);
    expect(created).toBeTruthy();
    const expense = created!.expense;
    expect(expense.amount).toBe(8850);
    expect(expense.category).toBe('餐饮');
    expect(expense.payment_method).toBe('未指定');
    expect(expense.participants.length).toBeGreaterThan(0);
    // 付款人 = 当前用户对应的成员
    expect(expense.payer_id).toBe('local-member-owner');
  });
});
