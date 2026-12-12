/**
 * 「待同步账单」的本地视图（overlay）。
 * ---------------------------------------------------------------
 * 【要解决的问题】离线记的账必须**立刻看得见**。若列表只读服务端，
 * 用户在飞机上记完一笔、页面却什么都没有 —— 这是离线优先原则明确不允许的。
 *
 * 【做法】远端模式下，账单列表 = **服务端已落地的账单** + **队列里待推送的创建**。
 * 待同步行的 id 带 {@link PENDING_EXPENSE_PREFIX} 前缀，UI 据此打「待同步」标记，
 * 推送成功后该行自然消失（服务端返回的真实行会出现）。
 *
 * 【边界】本文件只做「队列行 → Expense 视图」的**投影**，不写库、不发请求；
 * 分摊份额用共享包的 `splitEqual`，与 App 其它地方的算法同源。
 */
import { splitEqual } from '@tripatlas/shared/split';
import type { Expense } from '@tripatlas/shared/types';

import type { OutboxRow } from './types';

/** 待同步账单的 id 前缀（服务端 id 是 UUID，不会撞上）。 */
export const PENDING_EXPENSE_PREFIX = 'pending-expense:';

/**
 * 由幂等键生成待同步账单的展示 id。
 *
 * @param clientMutationId 幂等键
 * @returns 展示 id
 */
export function pendingExpenseId(clientMutationId: string): string {
  return `${PENDING_EXPENSE_PREFIX}${clientMutationId}`;
}

/**
 * 判断是否为待同步账单。
 *
 * @param expenseId 账单 id
 * @returns 是否待同步
 */
export function isPendingExpenseId(expenseId: string): boolean {
  return expenseId.startsWith(PENDING_EXPENSE_PREFIX);
}

/**
 * 把「待推送的创建」投影成可展示的 Expense。
 *
 * 只处理 `entity = expense` 且 `op = create` 的条目；其余返回 null
 * （更新/删除在服务端落地前不做乐观展示 —— 本地没有完整的旧值可合并，
 * 硬做反而会出现「删了又回来」的鬼影）。
 *
 * @param row 队列行
 * @returns 账单视图；不适用时为 null
 */
export function expenseFromOutboxRow(row: OutboxRow): Expense | null {
  if (row.entity !== 'expense' || row.op !== 'create') return null;

  const payload = row.payload;
  const amount = Number(payload['amount'] ?? 0);
  const participants = Array.isArray(payload['participants'])
    ? (payload['participants'] as string[]).map(String)
    : [];
  const payerId = String(payload['payer_id'] ?? participants[0] ?? '');

  if (!Number.isSafeInteger(amount) || participants.length === 0) return null;

  const shares: Record<string, number> = {};
  for (const share of splitEqual(amount, participants, participants)) {
    shares[share.member_id] = share.amount;
  }

  const note = typeof payload['note'] === 'string' ? payload['note'] : undefined;

  return {
    id: pendingExpenseId(row.client_mutation_id),
    occurred_on: String(payload['occurred_on'] ?? row.created_at.slice(0, 10)),
    phase_auto: true,
    category: String(payload['category'] ?? '其他') as Expense['category'],
    payment_method: String(payload['payment_method'] ?? '现金') as Expense['payment_method'],
    payer_id: payerId,
    amount,
    currency: 'CNY',
    unit_basis: String(payload['unit_basis'] ?? 'per_person') as Expense['unit_basis'],
    split_mode: 'equal',
    participants,
    shares,
    ...(note ? { note } : {}),
  };
}
