/**
 * 页面级集成测试。
 * ---------------------------------------------------------------
 * 验证「客户端页面消费的确实是共享包的渲染产物」，
 * 以及结算面板的数值确实来自共享包的算法。
 */
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RouterProvider, createMemoryRouter, Outlet } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { renderTripFragment } from '@tripatlas/shared/renderer';
import { settle, type Share } from '@tripatlas/shared/split';
import { formatCents } from '@tripatlas/shared/money';

import { AppShell } from '../components/AppShell';
import { SettlementPanel } from '../components/SettlementPanel';
import { ItineraryTab } from '../pages/ItineraryTab';
import type { PlanDetail } from '../api/types';
import type { PlanDetailContext } from '../pages/PlanDetailPage';
import { buildSeedTrip } from './fixtures/seed';

/** 构造一个计划详情（数据来自共享包迁移结果）。 */
function buildPlan(): PlanDetail {
  const trip = buildSeedTrip();
  return {
    id: 'local-demo-plan',
    name: trip.title,
    subtitle: trip.subtitle,
    origin: trip.meta.origin,
    destinations: trip.meta.destinations,
    headcount: trip.meta.travelers,
    headcount_pending: 0,
    status: 'active',
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    capabilities: ['C01', 'C03', 'C05'],
    itinerary: trip,
  };
}

describe('行程 Tab（消费共享包渲染产物）', () => {
  it('页面里挂载的是共享包 renderTripFragment 的产物', async () => {
    const plan = buildPlan();
    const sharedFragment = renderTripFragment(plan.itinerary);

    const router = createMemoryRouter(
      [
        {
          path: '/',
          element: <Outlet context={{ plan } satisfies PlanDetailContext} />,
          children: [{ index: true, element: <ItineraryTab /> }],
        },
      ],
      { initialEntries: ['/'] },
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );

    const host = await screen.findByTestId('trip-render-host');
    const html = host.innerHTML;

    // 三个 Tab 的骨架标记来自共享包
    expect(html).toContain('data-panel="trip"');
    expect(html).toContain('data-panel="cost"');
    expect(html).toContain('data-panel="stay"');
    expect(html).toContain('data-sk="app"');

    // 行程内容与共享包片段一致（仅移除渲染器 CSS 块）。
    // 注意：共享包的运行时脚本会在挂载后**重绘**行程日卡片（同一份实现），
    // 因此这里比对「静态骨架 + 资产块」这些不会被重绘的部分。
    const cssBlock = /<style[^>]*id="trip-css"[^>]*>[\s\S]*?<\/style>/g;
    const template = document.createElement('template');
    template.innerHTML = sharedFragment.replace(cssBlock, '');

    // 骨架指纹（由共享包计算）
    expect(host.querySelector('#app')?.getAttribute('data-fingerprint')).toBe(
      template.content.querySelector('#app')?.getAttribute('data-fingerprint'),
    );
    // 契约 / 渲染器版本
    expect(host.querySelector('#app')?.getAttribute('data-contract-version')).toBe(
      template.content.querySelector('#app')?.getAttribute('data-contract-version'),
    );
    expect(host.querySelector('#app')?.getAttribute('data-renderer-version')).toBe(
      template.content.querySelector('#app')?.getAttribute('data-renderer-version'),
    );
    // 渲染器运行时脚本逐字一致（同一份实现）
    expect(host.querySelector('script#trip-renderer')?.textContent).toBe(
      template.content.querySelector('script#trip-renderer')?.textContent,
    );
    // 样式令牌块逐字一致（受保护配色来自共享包）
    expect(host.querySelector('style#trip-tokens')?.textContent).toBe(
      template.content.querySelector('style#trip-tokens')?.textContent,
    );
    // 骨架标记集合一致
    const markersOf = (root: ParentNode): string[] =>
      Array.from(root.querySelectorAll('[data-sk]')).map((el) => el.getAttribute('data-sk') ?? '');
    expect(markersOf(host)).toEqual(markersOf(template.content));
    // 行程日卡片数量与数据一致
    expect(host.querySelectorAll('#daylist .daycard').length).toBe(plan.itinerary.days.length);

    // 导出按钮用的是同一份渲染器
    expect(screen.getByText('导出 HTML')).toBeTruthy();
    expect(screen.getByText('导出契约包')).toBeTruthy();
  });
});

describe('结算面板（数值来自共享包算法）', () => {
  it('净额与最少转账建议与 settle() 一致', () => {
    const members = [
      {
        id: 'm1',
        user_id: 'u1',
        plan_id: 'p1',
        display_name: '甲',
        role: 'owner' as const,
        contact: 'none' as const,
        joined_at: '2026-12-01T00:00:00.000Z',
        status: 'active' as const,
      },
      {
        id: 'm2',
        user_id: 'u2',
        plan_id: 'p1',
        display_name: '乙',
        role: 'participant' as const,
        contact: 'none' as const,
        joined_at: '2026-12-01T00:00:00.000Z',
        status: 'active' as const,
      },
    ];

    const shares: Share[] = [
      { member_id: 'm1', amount: 5000 },
      { member_id: 'm2', amount: 5000 },
    ];
    const expected = settle(shares, { m1: 10000 });

    const expenses = [
      {
        id: 'e1',
        occurred_on: '2027-01-20',
        phase_auto: true,
        category: '住宿' as const,
        payment_method: '现金' as const,
        payer_id: 'm1',
        amount: 10000,
        currency: 'CNY',
        unit_basis: 'per_group' as const,
        split_mode: 'equal' as const,
        participants: ['m1', 'm2'],
        shares: { m1: 5000, m2: 5000 },
      },
    ];

    const { container } = render(
      <SettlementPanel expenses={expenses} members={members} currentMemberId="m1" />,
    );

    // 净额列：甲 +¥50（应收）、乙 -¥50（应付）
    const cells = Array.from(container.querySelectorAll('td')).map((td) => td.textContent ?? '');
    expect(cells.some((cell) => cell.includes('¥50') && cell.includes('应收'))).toBe(true);
    expect(cells.some((cell) => cell.includes('-¥50') && cell.includes('应付'))).toBe(true);

    // 甲垫付 100 元、乙应付 50 元 → 乙应向甲付 50 元（from = 净额 < 0 的一方）
    expect(expected.transfers).toHaveLength(1);
    expect(expected.transfers[0]).toMatchObject({ from: 'm2', to: 'm1', amount: 5000 });
    const transferText = container.querySelector('.app-list__title')?.textContent ?? '';
    expect(transferText.replace(/\s+/g, '')).toBe('乙→甲');
    expect(container.querySelector('.app-list__item strong')?.textContent).toBe(
      formatCents(expected.transfers[0].amount),
    );
  });

  it('没有账单时提示无需转账', () => {
    render(<SettlementPanel expenses={[]} members={[]} />);
    expect(screen.getByText(/没有需要转账的款项/)).toBeTruthy();
  });
});

describe('应用外壳', () => {
  it('顶栏展示运行模式', () => {
    render(
      <AppShell title="测试">
        <p>内容</p>
      </AppShell>,
    );
    expect(screen.getByText('本地模式')).toBeTruthy();
  });
});
