/**
 * 记账 Tab（个人 / 团队账单 + 结算）。
 * ---------------------------------------------------------------
 * 金额展示一律用共享包的 `formatCents`；
 * 分摊与结算一律用共享包的 `settle` / `personalStats`。
 *
 * 【离线优先】「记一笔」走仓储的 `createExpense`：远端模式下**先入队再推送**，
 * 断网也能记，联网后自动补上。待同步的行带「待同步」标记，
 * 顶栏徽标显示待同步条数并提供手动重试。
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useOutletContext } from 'react-router-dom';

import { SettlementPanel } from '../components/SettlementPanel';
import { EmptyState } from '../components/EmptyState';
import { EXPENSE_CATEGORIES, PAYMENT_METHODS } from '@tripatlas/shared/constants';
import { formatCents } from '@tripatlas/shared/money';
import { getRepository, type CreateExpenseInput } from '../data/repository';
import { useSessionStore } from '../state/sessionStore';
import { formatDate, parseYuanToCents } from '../lib/format';
import { isPendingExpenseId } from '../sync/overlay';
import type { PlanDetailContext } from './PlanDetailPage';

/** 今天的 `YYYY-MM-DD`（按设备本地时区；记账日期以用户所选为准）。 */
function today(): string {
  const now = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** 记账 Tab。 */
export function ExpenseTab(): JSX.Element {
  const { plan } = useOutletContext<PlanDetailContext>();
  const repository = getRepository();
  const queryClient = useQueryClient();

  const [showForm, setShowForm] = useState(false);

  const expensesQuery = useQuery({
    queryKey: ['expenses', plan.id],
    queryFn: () => repository.listExpenses(plan.id),
  });
  const membersQuery = useQuery({
    queryKey: ['members', plan.id],
    queryFn: () => repository.listMembers(plan.id),
  });

  const expenses = useMemo(() => expensesQuery.data ?? [], [expensesQuery.data]);
  const members = useMemo(() => membersQuery.data ?? [], [membersQuery.data]);

  /** 当前用户在本计划里的成员 id（`Member.id`，不是平台用户 id）。 */
  const userId = useSessionStore((state) => state.user?.id ?? null);
  const myMemberId = useMemo(
    () => members.find((member) => member.user_id === userId)?.id,
    [members, userId],
  );

  const createMutation = useMutation({
    mutationFn: (input: CreateExpenseInput) => repository.createExpense(plan.id, input),
    onSuccess: () => {
      // 队列已更新，列表要重算（待同步行 + 服务端已落地行）
      void queryClient.invalidateQueries({ queryKey: ['expenses', plan.id] });
      setShowForm(false);
    },
  });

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
        <button type="button" className="app-button" onClick={() => setShowForm(true)}>
          仍要记一笔
        </button>
      </div>
    );
  }

  /**
   * 成员 id → 显示名。
   *
   * 【为什么不再兜底成 id】成员 id 形如 `local-member-xxx` / `mem_xxx`，
   * 直接显示就是「分摊里出现英文」。id 对不上时按 `user_id` 再找一次，
   * 仍然找不到才显示「未知成员」。
   */
  const nameOf = (memberId: string): string => {
    const byId = members.find((member) => member.id === memberId);
    if (byId) return byId.display_name;
    const byUser = members.find((member) => member.user_id === memberId);
    return byUser?.display_name ?? '未知成员';
  };

  return (
    <>
      {/* 优先团队：先看「每人净额 / 最少转账」，再看逐笔明细 */}
      {expenses.length > 0 ? (
        <SettlementPanel expenses={expenses} members={members} currentMemberId={myMemberId} />
      ) : null}

      <div className="app-card">
        <div className="app-card__header">
          <h2 className="app-card__title">账单明细</h2>
          <button
            type="button"
            className="app-button"
            onClick={() => setShowForm((open) => !open)}
            aria-expanded={showForm}
          >
            {showForm ? '收起' : '记一笔'}
          </button>
        </div>

        {showForm ? (
          <ExpenseForm
            members={members}
            submitting={createMutation.isPending}
            error={createMutation.error}
            onSubmit={(input) => createMutation.mutate(input)}
          />
        ) : null}

        {expenses.length === 0 ? (
          <EmptyState
            title="还没有账单"
            description="记录第一笔支出后，结算清单会自动算出每人应付与最少转账方案。"
          />
        ) : (
          <ul className="app-list">
            {expenses.map((expense) => (
              <li className="app-list__item" key={expense.id}>
                <div className="app-list__main">
                  <div className="app-list__title">
                    {expense.category} · {formatCents(expense.amount)}
                    {isPendingExpenseId(expense.id) ? (
                      <span className="app-tag app-tag--pending">待同步</span>
                    ) : null}
                  </div>
                  <div className="app-muted">
                    {formatDate(expense.occurred_on)} · {nameOf(expense.payer_id)} 付款
                    {expense.payment_method && expense.payment_method !== '未指定'
                      ? ` · ${expense.payment_method}`
                      : ''}
                  </div>
                  {expense.note ? <div className="app-muted">{expense.note}</div> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

    </>
  );
}

/** 记账表单入参。 */
interface ExpenseFormProps {
  /** 可选成员。 */
  members: { id: string; display_name: string }[];
  /** 是否正在提交。 */
  submitting: boolean;
  /** 提交错误。 */
  error: unknown;
  /** 提交。 */
  onSubmit: (input: CreateExpenseInput) => void;
}

/**
 * 「记一笔」表单（记账的核心字段）。
 *
 * 刻意**不做**的字段（留给后续迭代，不在本表单假装支持）：
 * 单价 × 数量、票据上传、外币汇率、阶段手工指定（`phase_auto` 由服务端按日期推导）。
 */
function ExpenseForm({ members, submitting, error, onSubmit }: ExpenseFormProps): JSX.Element {
  const [amountText, setAmountText] = useState('');
  const [occurredOn, setOccurredOn] = useState(today());
  const [category, setCategory] = useState<string>(EXPENSE_CATEGORIES[0]);
  const [paymentMethod, setPaymentMethod] = useState<string>('未指定');
  const [payerId, setPayerId] = useState<string>(members[0]?.id ?? '');
  const [participants, setParticipants] = useState<string[]>(members.map((member) => member.id));
  const [note, setNote] = useState('');

  const cents = parseYuanToCents(amountText);
  const amountError = amountText !== '' && cents === null ? '金额格式不正确（最多两位小数）' : null;
  const canSubmit =
    cents !== null && cents > 0 && payerId !== '' && participants.length > 0 && !submitting;

  const toggleParticipant = (memberId: string): void => {
    setParticipants((current) =>
      current.includes(memberId)
        ? current.filter((id) => id !== memberId)
        : [...current, memberId],
    );
  };

  return (
    <form
      className="app-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (cents === null || cents <= 0) return;
        onSubmit({
          occurred_on: occurredOn,
          category: category as CreateExpenseInput['category'],
          payment_method: paymentMethod as CreateExpenseInput['payment_method'],
          payer_id: payerId,
          amount: cents,
          unit_basis: 'per_group',
          participants,
          ...(note.trim() ? { note: note.trim() } : {}),
        });
      }}
    >
      <label className="app-field">
        <span>金额（元）</span>
        <input
          className="app-input"
          inputMode="decimal"
          placeholder="0.00"
          value={amountText}
          onChange={(event) => setAmountText(event.target.value)}
          aria-invalid={amountError !== null}
        />
      </label>
      {amountError ? <p className="app-error app-muted">{amountError}</p> : null}

      <label className="app-field">
        <span>日期</span>
        <input
          className="app-input"
          type="date"
          value={occurredOn}
          onChange={(event) => setOccurredOn(event.target.value)}
        />
      </label>

      <label className="app-field">
        <span>费用类型</span>
        <select
          className="app-input"
          value={category}
          onChange={(event) => setCategory(event.target.value)}
        >
          {EXPENSE_CATEGORIES.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
      </label>

      <label className="app-field">
        <span>支付方式</span>
        <select
          className="app-input"
          value={paymentMethod}
          onChange={(event) => setPaymentMethod(event.target.value)}
        >
          {PAYMENT_METHODS.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
      </label>

      <label className="app-field">
        <span>付款人</span>
        <select
          className="app-input"
          value={payerId}
          onChange={(event) => setPayerId(event.target.value)}
        >
          {members.map((member) => (
            <option key={member.id} value={member.id}>
              {member.display_name}
            </option>
          ))}
        </select>
      </label>

      <fieldset className="app-field">
        <legend>分摊成员</legend>
        {members.map((member) => (
          <label key={member.id} className="app-checkbox">
            <input
              type="checkbox"
              checked={participants.includes(member.id)}
              onChange={() => toggleParticipant(member.id)}
            />
            <span>{member.display_name}</span>
          </label>
        ))}
      </fieldset>

      <label className="app-field">
        <span>备注（可选，≤ 200 字）</span>
        <input
          className="app-input"
          value={note}
          maxLength={200}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>

      {error ? <p className="app-error">{(error as Error).message}</p> : null}

      <button type="submit" className="app-button" disabled={!canSubmit}>
        {submitting ? '保存中…' : '保存'}
      </button>
    </form>
  );
}
