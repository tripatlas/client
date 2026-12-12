/**
 * 结算面板（净额表 + 最少转账清单）。
 * ---------------------------------------------------------------
 * 【算法唯一来源】分摊与结算**全部**来自 `@tripatlas/shared/split`：
 * - `settle()` 计算每人应付 / 已付 / 净额与最少转账建议；
 * - `personalStats()` 计算「团队人均」与「分摊口径人均」两个值。
 * 本组件**不写任何金额计算**。
 */
import { useMemo } from 'react';
import type { Expense, Member } from '@tripatlas/shared/types';
import { personalStats, settle, type Share } from '@tripatlas/shared/split';
import { formatCents } from '@tripatlas/shared/money';

interface SettlementPanelProps {
  /** 账单集合。 */
  expenses: readonly Expense[];
  /** 成员集合。 */
  members: readonly Member[];
  /**
   * 当前用户**所在计划的成员 id**（`Member.id`）。
   *
   * ⚠️ **注意 id 空间**：成员 id（`Member.id`）与平台用户 id（`Member.user_id`）
   * 是两套不同的 id。账单上的 `payer_id` / `shares` 的键都是**成员 id**，
   * 因此这里必须传成员 id —— 传平台用户 id 会导致「自己付的账单」认不出来。
   */
  currentMemberId?: string;
}

/** 结算面板。 */
export function SettlementPanel({
  expenses,
  members,
  currentMemberId,
}: SettlementPanelProps): JSX.Element {
  const view = useMemo(() => {
    const shares: Share[] = [];
    for (const expense of expenses) {
      for (const [memberId, amount] of Object.entries(expense.shares)) {
        shares.push({ member_id: memberId, amount });
      }
    }
    const payers: Record<string, number> = {};
    for (const expense of expenses) {
      payers[expense.payer_id] = (payers[expense.payer_id] ?? 0) + expense.amount;
    }
    const settlement = settle(shares, payers);
    const stats = personalStats(expenses, members);
    const nameOf = (memberId: string): string =>
      members.find((member) => member.id === memberId)?.display_name ?? memberId;
    return { settlement, stats, nameOf };
  }, [expenses, members]);

  const { settlement, stats, nameOf } = view;

  return (
    <>
      <div className="app-card">
        <h2 className="app-card__title">人均口径</h2>
        <div className="app-stats">
          <div className="app-stat">
            <div className="app-stat__label">团队人均</div>
            <div className="app-stat__value">{formatCents(stats.team_per_capita)}</div>
          </div>
          <div className="app-stat">
            <div className="app-stat__label">分摊口径人均</div>
            <div className="app-stat__value">{formatCents(stats.share_per_capita)}</div>
          </div>
          <div className="app-stat">
            <div className="app-stat__label">团队总额</div>
            <div className="app-stat__value">{formatCents(stats.team_total)}</div>
          </div>
          <div className="app-stat">
            <div className="app-stat__label">成员数</div>
            <div className="app-stat__value">{stats.member_count}</div>
          </div>
        </div>
        {stats.same ? null : (
          <p className="app-muted" style={{ marginTop: 8 }}>
            存在未参与分摊的成员，两个口径不同：团队总额包含其私有支出。
          </p>
        )}
      </div>

      <div className="app-card">
        <h2 className="app-card__title">每人净额</h2>
        <table className="app-table app-table--responsive">
          <thead>
            <tr>
              <th>成员</th>
              <th>应付</th>
              <th>已付</th>
              <th>净额</th>
            </tr>
          </thead>
          <tbody>
            {members.map((member) => {
              const net = settlement.net[member.id] ?? 0;
              const state = net > 0 ? '应收' : net < 0 ? '应付' : '已结清';
              return (
                <tr key={member.id}>
                  <td>
                    {member.display_name}
                    {member.id === currentMemberId ? '（我）' : ''}
                  </td>
                  <td>{formatCents(settlement.due[member.id] ?? 0)}</td>
                  <td>{formatCents(settlement.paid[member.id] ?? 0)}</td>
                  <td>
                    {formatCents(net)} · {state}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="app-muted" style={{ marginTop: 8 }}>
          自检：Σ 净额 = {formatCents(
            Object.values(settlement.net).reduce((sum, value) => sum + value, 0),
          )}
          {settlement.balanced ? '（已平衡）' : '（不平衡，请检查账单）'}
        </p>
      </div>

      <div className="app-card">
        <h2 className="app-card__title">最少转账建议</h2>
        {settlement.transfers.length === 0 ? (
          <p className="app-muted">没有需要转账的款项 —— 大家已经结清。</p>
        ) : (
          <ul className="app-list">
            {settlement.transfers.map((transfer) => (
              <li className="app-list__item" key={`${transfer.from}-${transfer.to}`}>
                <div className="app-list__main">
                  <div className="app-list__title">
                    {nameOf(transfer.from)} → {nameOf(transfer.to)}
                  </div>
                  <div className="app-muted">结算金额</div>
                </div>
                <strong>{formatCents(transfer.amount)}</strong>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
