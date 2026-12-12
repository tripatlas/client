/**
 * **id 空间**回归测试。
 * ---------------------------------------------------------------
 * 【为什么要有这个文件】
 * 计划内成员 id（`Member.id`）与平台用户 id（`Member.user_id`）是**两套不同的 id**。
 * 账单上的 `payer_id` 与 `shares` 的键都用**成员 id**。
 * 一旦把两者混用，「我付的账单」就认不出来（例如参与角色无法编辑/删除自己付款的账单）。
 *
 * 这类 bug 很隐蔽（类型都是 string，编译器发现不了），所以用测试钉死。
 */
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Expense, Member } from '@tripatlas/shared/types';

import { SettlementPanel } from '../components/SettlementPanel';

/** 成员 id 与平台用户 id **刻意不同**，避免测试自身掩盖问题。 */
const MEMBERS: Member[] = [
  {
    id: 'mem-1',
    user_id: 'user-1',
    plan_id: 'plan-1',
    display_name: '甲',
    role: 'owner',
    contact: 'none',
    joined_at: '2026-01-01T00:00:00.000Z',
    status: 'active',
  },
  {
    id: 'mem-2',
    user_id: 'user-2',
    plan_id: 'plan-1',
    display_name: '乙',
    role: 'participant',
    contact: 'none',
    joined_at: '2026-01-01T00:00:00.000Z',
    status: 'active',
  },
];

/** 一笔由「我」付款的账单。 */
const EXPENSES: Expense[] = [
  {
    id: 'expense-1',
    occurred_on: '2027-01-20',
    phase_auto: true,
    category: '住宿',
    payment_method: '现金',
    // payer_id 是**成员 id**（mem-1），不是平台用户 id（user-1）
    payer_id: 'mem-1',
    amount: 10000,
    currency: 'CNY',
    unit_basis: 'per_group',
    split_mode: 'equal',
    participants: ['mem-1', 'mem-2'],
    shares: { 'mem-1': 5000, 'mem-2': 5000 },
  },
];

describe('id 空间：成员 id vs 平台用户 id', () => {
  it('付款人按成员 id 解析出正确姓名（不会退化成原始 id）', () => {
    const { container } = render(
      <SettlementPanel expenses={EXPENSES} members={MEMBERS} currentMemberId="mem-1" />,
    );
    // 成员 id 被解析成了展示名，而不是把 id 本身显示出来
    expect(container.textContent).toContain('甲');
    expect(container.textContent).toContain('乙');
    expect(screen.queryByText('mem-1')).toBeNull();
    expect(screen.queryByText('mem-2')).toBeNull();
  });

  it('currentMemberId 传成员 id 时能正确标记「（我）」', () => {
    const { container } = render(
      <SettlementPanel expenses={EXPENSES} members={MEMBERS} currentMemberId="mem-1" />,
    );
    const marked = Array.from(container.querySelectorAll('td')).some((cell) =>
      (cell.textContent ?? '').includes('（我）'),
    );
    expect(marked).toBe(true);
  });

  it('传入平台用户 id 时不会误标「（我）」（说明两者确实不是同一套 id）', () => {
    const { container } = render(
      <SettlementPanel expenses={EXPENSES} members={MEMBERS} currentMemberId="user-1" />,
    );
    const marked = Array.from(container.querySelectorAll('td')).some((cell) =>
      (cell.textContent ?? '').includes('（我）'),
    );
    expect(marked).toBe(false);
  });

  it('结算按成员 id 汇总，Σ 净额恒为 0', () => {
    const { container } = render(
      <SettlementPanel expenses={EXPENSES} members={MEMBERS} currentMemberId="mem-1" />,
    );
    // 面板自检行会打印 Σ 净额；平衡时显示「已平衡」
    expect(container.textContent).toContain('已平衡');
  });
});
