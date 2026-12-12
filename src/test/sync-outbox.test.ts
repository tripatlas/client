/**
 * 离线队列（outbox）单元测试。
 * ---------------------------------------------------------------
 * 覆盖的是**队列不变量**，不是 UI：
 * - 幂等键唯一且稳定（重试不会换键，否则服务端幂等失效）；
 * - FIFO 取出 + 退避时间生效；
 * - 失败**不丢条目**（只改状态），超过上限才转 `failed`；
 * - 手动重试能把 `failed` / `conflict` 拉回 `pending`。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { TripAtlasLocalDb } from '../db/local';
import {
  backoffMs,
  countByState,
  enqueue,
  listRows,
  markAttemptFailed,
  markConflict,
  newMutationId,
  remove,
  retryAllFailed,
  takeDue,
  toMutation,
} from '../sync/outbox';
import { BACKOFF_MAX_MS, MAX_ATTEMPTS } from '../sync/types';

/** 队列归属用户（多账号隔离后，入队必须带归属）。 */
const OWNER = 'user-a';

/** 创建独立测试库。 */
const created: TripAtlasLocalDb[] = [];

function createDb(): TripAtlasLocalDb {
  const db = new TripAtlasLocalDb(`outbox-test-${Math.random().toString(36).slice(2)}`);
  created.push(db);
  return db;
}

afterEach(async () => {
  for (const db of created.splice(0)) {
    await db.delete().catch(() => undefined);
  }
});

/** 固定时钟工厂。 */
function clock(start = '2026-12-12T00:00:00.000Z'): { now: () => Date; advance: (ms: number) => void } {
  let current = new Date(start).getTime();
  return {
    now: () => new Date(current),
    advance: (ms: number) => {
      current += ms;
    },
  };
}

describe('离线队列 outbox', () => {
  it('入队生成唯一幂等键，且默认立即可推送', async () => {
    const db = createDb();
    const a = await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'create', plan_id: 'p1', payload: { amount: 100 } });
    const b = await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'create', plan_id: 'p1', payload: { amount: 200 } });

    expect(a.client_mutation_id).not.toBe(b.client_mutation_id);
    expect(a.state).toBe('pending');
    expect(a.attempts).toBe(0);
    expect(a.next_attempt_at).toBe(a.created_at);
    expect(await db.outbox.count()).toBe(2);
  });

  it('幂等键格式合法（UUID v4 或退化形式）', () => {
    const id = newMutationId();
    expect(id.length).toBeGreaterThan(8);
    expect(id).toMatch(/^[0-9a-f-]+$/);
  });

  it('按 FIFO 取出；未到退避时间的条目不会被取出', async () => {
    const db = createDb();
    const c = clock();
    const blocked = await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'create', plan_id: 'p1', payload: {} }, c.now);
    c.advance(1000);
    const otherPlan = await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'create', plan_id: 'p2', payload: {} }, c.now);
    c.advance(1000);

    // 让 p1 的第一条进入退避
    await markAttemptFailed(db, blocked.client_mutation_id, 'boom', c.now, () => 0);

    const due = await takeDue(db, 10, OWNER, c.now);
    // p1 被退避挡住，p2 不受影响
    expect(due.map((row) => row.client_mutation_id)).toEqual([otherPlan.client_mutation_id]);
  });

  it('同一计划的变更保序：前一条在退避时，后续变更不得插队', async () => {
    const db = createDb();
    const c = clock();
    const first = await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'create', plan_id: 'p1', payload: {} }, c.now);
    c.advance(1000);
    await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'update', plan_id: 'p1', payload: { id: 'e1' } }, c.now);
    c.advance(1000);

    await markAttemptFailed(db, first.client_mutation_id, 'boom', c.now, () => 0);

    // update 本身已到期，但它的 create 还没推上去 —— 必须先等 create
    expect(await takeDue(db, 10, OWNER, c.now)).toHaveLength(0);
  });

  it('别的账号的条目不会被取出（多账号隔离）', async () => {
    const db = createDb();
    await enqueue(db, { owner_user_id: 'user-b', entity: 'expense', op: 'create', plan_id: 'p1', payload: {} });
    expect(await takeDue(db, 10, OWNER)).toHaveLength(0);
    expect(await takeDue(db, 10, 'user-b')).toHaveLength(1);
  });

  it('退避时长单调递增且封顶', () => {
    const noJitter = (): number => 0;
    const values = [1, 2, 3, 4, 5, 6, 7, 8, 20].map((n) => backoffMs(n, noJitter));
    for (let i = 1; i < values.length; i += 1) {
      expect(values[i]).toBeGreaterThanOrEqual(values[i - 1]);
    }
    expect(values[values.length - 1]).toBeLessThanOrEqual(BACKOFF_MAX_MS);
  });

  it('失败只改状态不丢条目；超过上限转 failed', async () => {
    const db = createDb();
    const c = clock();
    const row = await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'create', plan_id: 'p1', payload: {} }, c.now);

    for (let i = 0; i < MAX_ATTEMPTS - 1; i += 1) {
      const next = await markAttemptFailed(db, row.client_mutation_id, 'net down', c.now, () => 0);
      expect(next?.state).toBe('pending');
    }
    const last = await markAttemptFailed(db, row.client_mutation_id, 'net down', c.now, () => 0);
    expect(last?.state).toBe('failed');
    expect(last?.attempts).toBe(MAX_ATTEMPTS);
    // 条目仍在表里 —— 绝不静默丢弃
    expect(await db.outbox.count()).toBe(1);
  });

  it('冲突条目保留并带服务端值', async () => {
    const db = createDb();
    const row = await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'update', plan_id: 'p1', payload: { id: 'e1' } });
    await markConflict(db, row.client_mutation_id, { amount: 999 }, '版本已变化');

    const stored = await db.outbox.get(row.client_mutation_id);
    expect(stored?.state).toBe('conflict');
    expect(stored?.server_value).toEqual({ amount: 999 });
    expect(await countByState(db)).toEqual({ pending: 0, conflict: 1, failed: 0 });
  });

  it('手动重试只重置 failed，不碰 conflict（否则会无限撞同一个版本）', async () => {
    const db = createDb();
    const c = clock();
    const conflicted = await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'create', plan_id: 'p1', payload: {} }, c.now);
    const exhausted = await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'create', plan_id: 'p2', payload: {} }, c.now);
    await markConflict(db, conflicted.client_mutation_id, { rev: 2 }, 'conflict');
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
      await markAttemptFailed(db, exhausted.client_mutation_id, 'boom', c.now, () => 0);
    }

    const reset = await retryAllFailed(db, OWNER, c.now);
    expect(reset).toBe(1);
    expect(await countByState(db)).toEqual({ pending: 1, conflict: 1, failed: 0 });
    const conflictRow = await db.outbox.get(conflicted.client_mutation_id);
    expect(conflictRow?.state).toBe('conflict');
    expect(conflictRow?.server_value).toEqual({ rev: 2 });
  });

  it('手动重试不会重置别的账号的条目', async () => {
    const db = createDb();
    const c = clock();
    const mine = await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'create', plan_id: 'p1', payload: {} }, c.now);
    const theirs = await enqueue(db, { owner_user_id: 'user-b', entity: 'expense', op: 'create', plan_id: 'p1', payload: {} }, c.now);
    for (const row of [mine, theirs]) {
      for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
        await markAttemptFailed(db, row.client_mutation_id, 'boom', c.now, () => 0);
      }
    }

    expect(await retryAllFailed(db, OWNER, c.now)).toBe(1);
    expect((await db.outbox.get(theirs.client_mutation_id))?.state).toBe('failed');
  });

  it('出队按 id 批量删除', async () => {
    const db = createDb();
    const a = await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'create', plan_id: 'p1', payload: {} });
    const b = await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'create', plan_id: 'p1', payload: {} });
    await remove(db, [a.client_mutation_id]);
    expect(await db.outbox.count()).toBe(1);
    expect((await listRows(db))[0].client_mutation_id).toBe(b.client_mutation_id);
  });

  it('队列行转 mutation 时带上幂等键与 base_rev', async () => {
    const db = createDb();
    const row = await enqueue(db, { owner_user_id: OWNER,
      entity: 'expense',
      op: 'update',
      plan_id: 'p1',
      payload: { id: 'e1', amount: 100 },
      base_rev: 3,
    });
    expect(toMutation(row)).toMatchObject({
      client_mutation_id: row.client_mutation_id,
      entity: 'expense',
      op: 'update',
      plan_id: 'p1',
      base_rev: 3,
    });
  });
});
