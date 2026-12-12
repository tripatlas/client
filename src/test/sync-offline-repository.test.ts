/**
 * 离线记账的端到端行为（仓储层）。
 * ---------------------------------------------------------------
 * 验证离线优先的两条硬要求：
 * 1. **离线能记**：断网时 `createExpense` 不抛错，条目进队列，列表里看得见（带待同步前缀）；
 * 2. **离线能看**：有网时把服务端账单写进本地缓存，断网后列表仍能读出来。
 *
 * 用真实的 `ApiClient` + 可编排的 `fetchImpl`，而不是 mock 仓储 ——
 * 这样连「网络失败被识别为 ApiError(status=0)」这条路径也一起验了。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ApiClient } from '../api/client';
import type { Expense } from '@tripatlas/shared/types';
import { RemoteRepository, type CreateExpenseInput } from '../data/repository';
import { TripAtlasLocalDb } from '../db/local';
import { useSessionStore } from '../state/sessionStore';
import { parseYuanToCents } from '../lib/format';
import { isPendingExpenseId } from '../sync/overlay';

/** 测试用的登录用户（远端仓储的记账会按它入队）。 */
const OWNER = 'user-a';

const created: TripAtlasLocalDb[] = [];

function createDb(): TripAtlasLocalDb {
  const db = new TripAtlasLocalDb(`repo-offline-test-${Math.random().toString(36).slice(2)}`);
  created.push(db);
  return db;
}

beforeEach(() => {
  // 远端记账要求「已登录」：队列条目必须有归属，否则换账号会记错账
  useSessionStore.getState().signIn('test-token', {
    id: OWNER,
    display_name: '测试用户',
    email: 'test@example.com',
    platform_role: 'user',
  });
});

afterEach(async () => {
  for (const db of created.splice(0)) {
    await db.delete().catch(() => undefined);
  }
  useSessionStore.getState().signOut();
  window.localStorage.clear();
});

/** 构造一个总是断网的客户端。 */
function offlineClient(): ApiClient {
  return new ApiClient({
    baseUrl: 'https://offline.example.invalid',
    fetchImpl: () => Promise.reject(new Error('Failed to fetch')),
    getToken: () => 'test-token',
  });
}

/** 构造一个返回固定账单列表的客户端。 */
function onlineClient(expenses: Expense[]): ApiClient {
  return new ApiClient({
    baseUrl: 'https://online.example.invalid',
    fetchImpl: () =>
      Promise.resolve(
        new Response(JSON.stringify(expenses), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    getToken: () => 'test-token',
  });
}

/** 一笔合法的记账入参（金额单位：分）。 */
const INPUT: CreateExpenseInput = {
  occurred_on: '2027-01-21',
  category: '餐饮',
  payment_method: '微信',
  payer_id: 'm1',
  amount: 25_800,
  unit_basis: 'per_person',
  participants: ['m1', 'm2', 'm3'],
  note: '三人晚饭',
};

describe('离线记账（远端模式）', () => {
  it('断网时 createExpense 不抛错，条目进队列并立刻出现在列表里', async () => {
    const db = createDb();
    const repo = new RemoteRepository(offlineClient(), db);

    const expense = await repo.createExpense('p1', INPUT);
    expect(isPendingExpenseId(expense.id)).toBe(true);
    expect(expense.amount).toBe(25_800);

    const queued = await db.outbox.toArray();
    expect(queued).toHaveLength(1);
    expect(queued[0].entity).toBe('expense');
    expect(queued[0].op).toBe('create');
    expect(queued[0].payload['amount']).toBe(25_800);

    const list = await repo.listExpenses('p1');
    expect(list).toHaveLength(1);
    expect(isPendingExpenseId(list[0].id)).toBe(true);
  });

  it('有网时把服务端账单写入缓存，断网后仍能读出来', async () => {
    const db = createDb();
    const remoteExpense: Expense = {
      id: 'e-real-1',
      occurred_on: '2027-01-20',
      phase_auto: true,
      category: '住宿',
      payment_method: '银行卡',
      payer_id: 'm1',
      amount: 120_000,
      currency: 'CNY',
      unit_basis: 'per_group',
      split_mode: 'equal',
      participants: ['m1', 'm2'],
      shares: { m1: 60_000, m2: 60_000 },
    };

    const online = new RemoteRepository(onlineClient([remoteExpense]), db);
    const first = await online.listExpenses('p1');
    expect(first.map((expense) => expense.id)).toEqual(['e-real-1']);
    expect(await db.expenses.count()).toBe(1);

    // 换成一个断网的仓储，读同一份缓存
    const offline = new RemoteRepository(offlineClient(), db);
    const second = await offline.listExpenses('p1');
    expect(second.map((expense) => expense.id)).toEqual(['e-real-1']);
  });

  it('缓存 + 待同步叠加：断网时既看到历史账单，也看到刚记的那笔', async () => {
    const db = createDb();
    const cached: Expense = {
      id: 'e-cached',
      occurred_on: '2027-01-19',
      phase_auto: true,
      category: '交通',
      payment_method: '现金',
      payer_id: 'm1',
      amount: 5_000,
      currency: 'CNY',
      unit_basis: 'per_group',
      split_mode: 'equal',
      participants: ['m1'],
      shares: { m1: 5_000 },
    };
    await new RemoteRepository(onlineClient([cached]), db).listExpenses('p1');

    const offline = new RemoteRepository(offlineClient(), db);
    await offline.createExpense('p1', INPUT);
    const list = await offline.listExpenses('p1');

    expect(list).toHaveLength(2);
    expect(list.filter((expense) => isPendingExpenseId(expense.id))).toHaveLength(1);
    expect(list.filter((expense) => !isPendingExpenseId(expense.id)).map((expense) => expense.id)).toEqual([
      'e-cached',
    ]);
  });

  it('金额护栏：非安全整数 / 0 / 无参与人一律拒绝', async () => {
    const db = createDb();
    const repo = new RemoteRepository(offlineClient(), db);

    await expect(repo.createExpense('p1', { ...INPUT, amount: 1.5 })).rejects.toThrow('安全整数');
    await expect(repo.createExpense('p1', { ...INPUT, amount: 0 })).rejects.toThrow('不能为 0');
    await expect(repo.createExpense('p1', { ...INPUT, participants: [] })).rejects.toThrow('至少选择');
    await expect(repo.createExpense('p1', { ...INPUT, note: 'x'.repeat(201) })).rejects.toThrow('200');
    // 被拒绝的请求不应污染队列
    expect(await db.outbox.count()).toBe(0);
  });
});

describe('元 → 分 解析', () => {
  it('整数、一位小数、两位小数都能精确转分', () => {
    expect(parseYuanToCents('12')).toBe(1200);
    expect(parseYuanToCents('12.5')).toBe(1250);
    expect(parseYuanToCents('12.50')).toBe(1250);
    expect(parseYuanToCents('0.01')).toBe(1);
    expect(parseYuanToCents(' 3.07 ')).toBe(307);
  });

  it('避开浮点误差（0.29 / 1.005 这类经典坑）', () => {
    expect(parseYuanToCents('0.29')).toBe(29);
    expect(parseYuanToCents('1.10')).toBe(110);
    expect(parseYuanToCents('1234.56')).toBe(123456);
  });

  it('非法输入返回 null', () => {
    expect(parseYuanToCents('')).toBeNull();
    expect(parseYuanToCents('abc')).toBeNull();
    expect(parseYuanToCents('1.234')).toBeNull();
    expect(parseYuanToCents('-5')).toBeNull();
    expect(parseYuanToCents('1,000')).toBeNull();
  });
});
