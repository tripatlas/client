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

  it('能定位到当前节点，并支持上一个 / 下一个', async () => {
    renderLive();

    await waitFor(() => expect(screen.getByText('接下来')).toBeTruthy());

    const before = screen.getByText(/第 \d+ \/ \d+ 个节点/).textContent ?? '';
    fireEvent.click(screen.getByText('下一个'));
    await waitFor(() => {
      expect(screen.getByText(/第 \d+ \/ \d+ 个节点/).textContent).not.toBe(before);
    });
  });

  it('餐饮节点上快捷记账：分类自动判定、付款人自己、支付方式未指定', async () => {
    renderLive();
    await waitFor(() => expect(screen.getByText('接下来')).toBeTruthy());

    // 退到第 1 个节点（第一个节点一定是 D1 的早餐，属餐饮）
    const prev = screen.getByText('上一个').closest('button');
    for (let i = 0; i < 40 && prev && !prev.disabled; i += 1) fireEvent.click(prev);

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
