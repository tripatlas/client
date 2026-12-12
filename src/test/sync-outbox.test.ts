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
    const a = await enqueue(db, { entity: 'expense', op: 'create', plan_id: 'p1', payload: { amount: 100 } });
    const b = await enqueue(db, { entity: 'expense', op: 'create', plan_id: 'p1', payload: { amount: 200 } });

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

  it('按 FIFO 取出，且未到退避时间的条目不取出', async () => {
    const db = createDb();
    const c = clock();
    const first = await enqueue(db, { entity: 'expense', op: 'create', plan_id: 'p1', payload: {} }, c.now);
    c.advance(1000);
    const second = await enqueue(db, { entity: 'expense', op: 'create', plan_id: 'p1', payload: {} }, c.now);
    c.advance(1000);

    // 让 first 进入退避
    await markAttemptFailed(db, first.client_mutation_id, 'boom', c.now, () => 0);

    const due = await takeDue(db, 10, c.now);
    expect(due.map((row) => row.client_mutation_id)).toEqual([second.client_mutation_id]);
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
    const row = await enqueue(db, { entity: 'expense', op: 'create', plan_id: 'p1', payload: {} }, c.now);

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
    const row = await enqueue(db, { entity: 'expense', op: 'update', plan_id: 'p1', payload: { id: 'e1' } });
    await markConflict(db, row.client_mutation_id, { amount: 999 }, '版本已变化');

    const stored = await db.outbox.get(row.client_mutation_id);
    expect(stored?.state).toBe('conflict');
    expect(stored?.server_value).toEqual({ amount: 999 });
    expect(await countByState(db)).toEqual({ pending: 0, conflict: 1, failed: 0 });
  });

  it('手动重试把 failed / conflict 拉回 pending 并清零 attempts', async () => {
    const db = createDb();
    const c = clock();
    const a = await enqueue(db, { entity: 'expense', op: 'create', plan_id: 'p1', payload: {} }, c.now);
    const b = await enqueue(db, { entity: 'expense', op: 'create', plan_id: 'p1', payload: {} }, c.now);
    await markConflict(db, a.client_mutation_id, null, 'conflict');
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
      await markAttemptFailed(db, b.client_mutation_id, 'boom', c.now, () => 0);
    }

    const reset = await retryAllFailed(db, c.now);
    expect(reset).toBe(2);
    expect(await countByState(db)).toEqual({ pending: 2, conflict: 0, failed: 0 });
    const rows = await listRows(db);
    expect(rows.every((row) => row.attempts === 0)).toBe(true);
  });

  it('出队按 id 批量删除', async () => {
    const db = createDb();
    const a = await enqueue(db, { entity: 'expense', op: 'create', plan_id: 'p1', payload: {} });
    const b = await enqueue(db, { entity: 'expense', op: 'create', plan_id: 'p1', payload: {} });
    await remove(db, [a.client_mutation_id]);
    expect(await db.outbox.count()).toBe(1);
    expect((await listRows(db))[0].client_mutation_id).toBe(b.client_mutation_id);
  });

  it('队列行转 mutation 时带上幂等键与 base_rev', async () => {
    const db = createDb();
    const row = await enqueue(db, {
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
