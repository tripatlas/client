/**
 * QA 独立验证（客户端仓）——「接下来」单卡滑动 + 时段切换边界。
 * 不复用工程师用例，专门验证边界：到达最后一个时段时「下一个」必须禁用，
 * 而不是按「节点下标」判定（节点下标会让按钮看起来可点但实际无反应）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

import { LiveTripPage } from '../pages/LiveTripPage';
import { localDb } from '../db/local';
import { useSessionStore } from '../state/sessionStore';
import { buildSeedTrip, SEED_PLAN_ID, seedTestData } from './fixtures/seed';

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

let mockPlan: {
  id: string;
  name: string;
  destinations: string[];
  itinerary: ReturnType<typeof buildSeedTrip>;
};

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    ...actual,
    useOutletContext: () => ({ plan: mockPlan }),
  };
});

beforeEach(async () => {
  await localDb.open();
  await Promise.all(localDb.tables.map((table) => table.clear()));
  localStorage.clear();
  useSessionStore.setState({
    token: 'local-session:me@example.com',
    user: { id: 'local-user-owner', display_name: '本机用户', platform_role: 'user' },
  });
});

describe('QA-E(client) · 在路上时段切换边界', () => {
  beforeEach(async () => {
    await seedTestData(localDb);
    mockPlan = { id: SEED_PLAN_ID, name: '合成样例', destinations: [], itinerary: buildSeedTrip() };
  });

  it('「接下来」一次只渲染一张卡，滑动可切换到下一张', async () => {
    renderLive();
    await waitFor(() => expect(screen.getByText('接下来')).toBeTruthy());

    const cards = document.querySelectorAll('[data-testid="live-next-node"]');
    expect(cards.length).toBe(1);

    const preview = screen.getByTestId('live-next-node');
    const before = preview.textContent ?? '';
    fireEvent.touchStart(preview, { changedTouches: [{ clientX: 240 }] });
    fireEvent.touchEnd(preview, { changedTouches: [{ clientX: 60 }] });
    await waitFor(() => {
      expect(screen.getByTestId('live-next-node').textContent).not.toBe(before);
    });
  });

  it('页面不提供「上一个 / 下一个」切换，当前节点由时间自动推断', async () => {
    renderLive();
    await waitFor(() => expect(screen.getByText('接下来')).toBeTruthy());

    // 手动切换按钮已移除：推进按时间推断，滑动只切换下方预览。
    expect(screen.queryByText('上一个')).toBeNull();
    expect(screen.queryByText('下一个')).toBeNull();

    // 进度条按当天时段显示（第 N / M 时段），由推断的当前节点决定。
    expect(screen.getByText(/第 \d+ \/ \d+ 时段/)).toBeTruthy();
  });
});
