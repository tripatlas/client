/**
 * 记账 Tab（个人 / 团队账单 + 结算）。
 * ---------------------------------------------------------------
 * 金额展示一律用共享包的 `formatCents`；
 * 分摊与结算一律用共享包的 `settle` / `personalStats`。
 */
import { useQuery } from '@tanstack/react-query';

import { SettlementPanel } from '../components/SettlementPanel';
import { EmptyState } from '../components/EmptyState';
import { formatCents } from '@tripatlas/shared/money';
import { getRepository } from '../data/repository';
import { formatDate } from '../lib/format';
import { useOutletContext } from 'react-router-dom';
import type { PlanDetailContext } from './PlanDetailPage';

/** 记账 Tab。 */
export function ExpenseTab(): JSX.Element {
  const { plan } = useOutletContext<PlanDetailContext>();
  const repository = getRepository();

  const expensesQuery = useQuery({
    queryKey: ['expenses', plan.id],
    queryFn: () => repository.listExpenses(plan.id),
  });
  const membersQuery = useQuery({
    queryKey: ['members', plan.id],
    queryFn: () => repository.listMembers(plan.id),
  });

  const expenses = expensesQuery.data ?? [];
  const members = membersQuery.data ?? [];

  if (expensesQuery.isPending || membersQuery.isPending) {
    return <p className="app-muted">加载中…</p>;
  }

  if (expensesQuery.isError || membersQuery.isError) {
    const message =
      (expensesQuery.error as Error | undefined)?.message ??
      (membersQuery.error as Error | undefined)?.message ??
      '加载失败';
    return (
      <div className="app-card app-error">
        <p>{message}</p>
      </div>
    );
  }

  if (expenses.length === 0) {
    return (
      <EmptyState
        title="还没有账单"
        description="记录第一笔支出后，结算清单会自动算出每人应付与最少转账方案。"
      />
    );
  }

  const nameOf = (memberId: string): string =>
    members.find((member) => member.id === memberId)?.display_name ?? memberId;

  return (
    <>
      <div className="app-card">
        <h2 className="app-card__title">账单明细</h2>
        <ul className="app-list">
          {expenses.map((expense) => (
            <li className="app-list__item" key={expense.id}>
              <div className="app-list__main">
                <div className="app-list__title">
                  {expense.category} · {formatCents(expense.amount)}
                </div>
                <div className="app-muted">
                  {formatDate(expense.occurred_on)} · {nameOf(expense.payer_id)} 付款 ·{' '}
                  {expense.payment_method}
                </div>
                {expense.note ? <div className="app-muted">{expense.note}</div> : null}
              </div>
            </li>
          ))}
        </ul>
      </div>

      <SettlementPanel expenses={expenses} members={members} />
    </>
  );
}
