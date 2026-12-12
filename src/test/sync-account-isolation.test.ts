/**
 * 账号隔离与本地库升级测试。
 * ---------------------------------------------------------------
 * 这一组防的是**最难发现、后果最重**的一类问题：同一台设备换账号时，
 * 上一个账号的数据被下一个账号读写。旅行场景里「一家人共用一个平板」
 * 是很常见的用法，因此这不是理论风险。
 *
 * 三条不变量：
 * 1. 队列条目带归属，引擎只推属于当前登录用户的条目；
 * 2. 登出清掉可重建的账单缓存，但**保留**尚未上传的队列（那是用户输入）；
 * 3. Dexie 升级（v1 → 最新）不丢数据；v2 遗留的无归属队列行会被回填。
 */
import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';

import { TripAtlasLocalDb } from '../db/local';
import { useSessionStore } from '../state/sessionStore';
import { clearExpenseCache } from '../sync';
import { countByState, enqueue, retryAllFailed, takeDue } from '../sync/outbox';
import type { Expense } from '@tripatlas/shared/types';

const created: TripAtlasLocalDb[] = [];

function uniqueName(): string {
  return `isolation-test-${Math.random().toString(36).slice(2)}`;
}

function openDb(name = uniqueName()): TripAtlasLocalDb {
  const db = new TripAtlasLocalDb(name);
  created.push(db);
  return db;
}

/** 造一笔账单行。 */
function expenseRow(id: string, origin: 'local' | 'cache' = 'cache'): {
  id: string;
  plan_id: string;
  origin: 'local' | 'cache';
  expense: Expense;
} {
  return {
    id,
    plan_id: 'p1',
    // 登出清理只认 `origin === 'cache'`：本地自记账是「以后要合并」的用户数据，
    // 不能跟着缓存一起删（旧实现 `expenses.clear()` 会把它一起清掉）。
    origin,
    expense: {
      id,
      occurred_on: '2027-01-20',
      phase_auto: true,
      category: '餐饮',
      payment_method: '现金',
      payer_id: 'm1',
      amount: 1_000,
      currency: 'CNY',
      unit_basis: 'per_group',
      split_mode: 'equal',
      participants: ['m1'],
      shares: { m1: 1_000 },
    },
  };
}

afterEach(async () => {
  for (const db of created.splice(0)) {
    await db.delete().catch(() => undefined);
  }
  useSessionStore.getState().signOut();
  window.localStorage.clear();
});

describe('本地库升级', () => {
  it('v1 库升到最新版本：已有计划 / 账单 / 成员零丢失，outbox 可写', async () => {
    const name = uniqueName();
    const legacy = new Dexie(name);
    legacy.version(1).stores({
      plans: 'id, name, updated_at',
      members: 'id, plan_id',
      expenses: 'id, plan_id, occurred_on',
      shares: 'id, plan_id, token',
    });
    await legacy.open();
    await legacy.table('plans').put({
      id: 'p1',
      name: '示例计划',
      subtitle: '',
      origin: '',
      destinations: [],
      headcount: 1,
      status: 'active',
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
      capabilities: [],
      itinerary: {},
    });
    await legacy.table('expenses').put(expenseRow('e1'));
    await legacy.table('members').put({
      id: 'm1',
      plan_id: 'p1',
      member: { id: 'm1', user_id: 'u1', plan_id: 'p1', display_name: '张三', role: 'owner', contact: 'none', joined_at: '2026-12-01T00:00:00.000Z', status: 'active' },
    });
    legacy.close();

    const db = openDb(name);
    expect(await db.plans.count()).toBe(1);
    expect(await db.expenses.count()).toBe(1);
    expect(await db.members.count()).toBe(1);

    // 新表可写
    const row = await enqueue(db, {
      owner_user_id: 'user-a',
      entity: 'expense',
      op: 'create',
      plan_id: 'p1',
      payload: { amount: 100 },
    });
    expect((await db.outbox.get(row.client_mutation_id))?.owner_user_id).toBe('user-a');
  });

  it('v2 遗留的无归属队列行：升级**不猜归属**（避免迁移时点串号）', async () => {
    const name = uniqueName();
    const legacy = new Dexie(name);
    legacy.version(1).stores({
      plans: 'id, name, updated_at',
      members: 'id, plan_id',
      expenses: 'id, plan_id, occurred_on',
      shares: 'id, plan_id, token',
    });
    legacy.version(2).stores({ outbox: 'client_mutation_id, state, plan_id, created_at' });
    await legacy.open();
    await legacy.table('outbox').put({
      client_mutation_id: 'legacy-m1',
      entity: 'expense',
      op: 'create',
      plan_id: 'p1',
      payload: { amount: 500 },
      created_at: '2026-12-01T00:00:00.000Z',
      state: 'pending',
      attempts: 0,
      next_attempt_at: '2026-12-01T00:00:00.000Z',
    });
    legacy.close();

    // A 退出、B 登录后才打开库 —— 这是共享设备最危险的时刻
    useSessionStore.getState().signIn('token-b', {
      id: 'user-b',
      display_name: 'B',
      email: 'b@example.com',
      platform_role: 'user',
    });

    const db = openDb(name);
    const row = await db.outbox.get('legacy-m1');
    // 不回填成 B：否则 A 的账会被 B 的令牌推上去
    expect(row?.owner_user_id).toBeUndefined();
    // 也不会被 B 自动推出去
    expect(await takeDue(db, 10, 'user-b')).toHaveLength(0);
  });

  it('无归属的遗留行仍然**可见**（计数不为 0），且能由用户主动重试认领', async () => {
    const db = openDb();
    // 直接写入一条无归属的遗留行
    await db.outbox.put({
      client_mutation_id: 'legacy-m2',
      owner_user_id: '',
      entity: 'expense',
      op: 'create',
      plan_id: 'p1',
      payload: { amount: 500 },
      created_at: '2026-12-01T00:00:00.000Z',
      state: 'failed',
      attempts: 8,
      next_attempt_at: '2026-12-01T00:00:00.000Z',
      last_error: '历史数据缺少归属',
    });

    // 可见：徽标数得到，不会变成「永不推送且不可见」的孤儿
    expect(await countByState(db, 'user-a')).toEqual({ pending: 0, conflict: 0, failed: 1 });

    // 主动重试 = 认领给当前用户
    expect(await retryAllFailed(db, 'user-a')).toBe(1);
    const row = await db.outbox.get('legacy-m2');
    expect(row?.owner_user_id).toBe('user-a');
    expect(row?.state).toBe('pending');
    expect(await takeDue(db, 10, 'user-a')).toHaveLength(1);
  });
});

describe('登出时的本地数据处置', () => {
  it('清空账单缓存，但保留本地自记账与未同步队列', async () => {
    const db = openDb();
    await db.expenses.put(expenseRow('e1'));
    await db.expenses.put(expenseRow('local-1', 'local'));
    await enqueue(db, { owner_user_id: 'user-a', entity: 'expense', op: 'create', plan_id: 'p1', payload: {} });

    await clearExpenseCache(db);

    // 缓存是可重建副本 → 清掉，避免换账号后读到上一个账号的账
    expect(await db.expenses.get('e1')).toBeUndefined();
    // 本地自记账是用户数据（等待合并）→ 必须保留
    expect(await db.expenses.get('local-1')).toBeDefined();
    // 队列是用户输入 → 必须保留，等本人重新登录继续同步
    expect(await db.outbox.count()).toBe(1);
  });

  it('IndexedDB 不可用时清理不抛错（隐私模式）', async () => {
    const db = openDb();
    await db.delete();
    await expect(clearExpenseCache(db)).resolves.toBeUndefined();
  });
});
