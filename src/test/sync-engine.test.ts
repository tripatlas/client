/**
 * 同步引擎（SyncEngine）单元测试。
 * ---------------------------------------------------------------
 * 服务端契约见平台仓 `modules/sync/service.ts`：push 返回逐条结果，
 * 状态为 `applied` / `already_applied` / `conflict` / `failed` / `unsupported`。
 *
 * 这里用**假 transport** 覆盖全部分支，重点验证三件事：
 * 1. 成功的条目**出队**，失败的条目**留下**；
 * 2. 冲突**不覆盖**，服务端值被保存下来；
 * 3. 网络异常整批退避，且重试时幂等键**不变**（否则服务端幂等失效 → 重复记账）。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { TripAtlasLocalDb } from '../db/local';
import { SyncEngine, cursorKeyFor, type SyncTransport } from '../sync/engine';
import { enqueue, listRows } from '../sync/outbox';
import type { SyncMutation, SyncPushResponse } from '../sync/types';
import { expenseFromOutboxRow, isPendingExpenseId, pendingExpenseId } from '../sync/overlay';

/** 队列归属用户。 */
const OWNER = 'user-a';

const created: TripAtlasLocalDb[] = [];

function createDb(): TripAtlasLocalDb {
  const db = new TripAtlasLocalDb(`engine-test-${Math.random().toString(36).slice(2)}`);
  created.push(db);
  return db;
}

afterEach(async () => {
  for (const db of created.splice(0)) {
    await db.delete().catch(() => undefined);
  }
  window.localStorage.clear();
});

/** 可编排的假 transport。 */
function fakeTransport(script: {
  push?: (mutations: readonly SyncMutation[]) => Promise<SyncPushResponse>;
  pull?: SyncTransport['pullSync'];
}): SyncTransport & { calls: SyncMutation[][] } {
  const calls: SyncMutation[][] = [];
  return {
    calls,
    async pushSync(mutations) {
      calls.push([...mutations]);
      if (!script.push) throw new Error('未编排 push');
      return script.push(mutations);
    },
    async pullSync(since, planId) {
      if (!script.pull) throw new Error('未编排 pull');
      return script.pull(since, planId);
    },
  };
}

/** 固定时钟。 */
function clock(): { now: () => Date; advance: (ms: number) => void } {
  let current = new Date('2026-12-12T00:00:00.000Z').getTime();
  return {
    now: () => new Date(current),
    advance: (ms: number) => {
      current += ms;
    },
  };
}

describe('同步引擎 flush', () => {
  it('成功推送的条目出队，但**不写 pull 游标**', async () => {
    const db = createDb();
    const row = await enqueue(db, { owner_user_id: OWNER,
      entity: 'expense',
      op: 'create',
      plan_id: 'p1',
      payload: { amount: 100 },
    });
    const transport = fakeTransport({
      push: async (mutations) => ({
        results: mutations.map((mutation) => ({
          client_mutation_id: mutation.client_mutation_id,
          status: 'applied' as const,
          rev: 1,
        })),
        server_cursor: '2026-12-12T00:00:01.000Z',
      }),
    });

    const engine = new SyncEngine({ db, transport, getOwnerUserId: () => OWNER });
    const summary = await engine.flush();

    expect(summary).toMatchObject({ attempted: 1, applied: 1, conflicts: 0, failed: 0, aborted: false });
    expect(await db.outbox.count()).toBe(0);
    // push 的 server_cursor 与「我拉到哪了」无关：写进去会把 pull 游标推到「现在」，
    // 从而永久跳过这期间别人产生的变更。
    expect(window.localStorage.getItem('tripatlas.sync.cursor:' + OWNER)).toBeNull();
    expect(transport.calls[0][0].client_mutation_id).toBe(row.client_mutation_id);
  });

  it('already_applied 也算成功（幂等重放不重复入账）', async () => {
    const db = createDb();
    await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'create', plan_id: 'p1', payload: {} });
    const transport = fakeTransport({
      push: async (mutations) => ({
        results: mutations.map((mutation) => ({
          client_mutation_id: mutation.client_mutation_id,
          status: 'already_applied' as const,
        })),
        server_cursor: 'c1',
      }),
    });

    const summary = await new SyncEngine({ db, transport, getOwnerUserId: () => OWNER }).flush();
    expect(summary.applied).toBe(1);
    expect(await db.outbox.count()).toBe(0);
  });

  it('冲突条目保留并记下服务端值（不静默覆盖）', async () => {
    const db = createDb();
    const row = await enqueue(db, { owner_user_id: OWNER,
      entity: 'expense',
      op: 'update',
      plan_id: 'p1',
      payload: { id: 'e1', amount: 500 },
      base_rev: 1,
    });
    const transport = fakeTransport({
      push: async (mutations) => ({
        results: mutations.map((mutation) => ({
          client_mutation_id: mutation.client_mutation_id,
          status: 'conflict' as const,
          message: '版本不一致',
          server_value: { amount: 900, revision: 2 },
        })),
        server_cursor: 'c1',
      }),
    });

    const summary = await new SyncEngine({ db, transport, getOwnerUserId: () => OWNER }).flush();
    expect(summary.conflicts).toBe(1);
    const stored = await db.outbox.get(row.client_mutation_id);
    expect(stored?.state).toBe('conflict');
    expect(stored?.server_value).toEqual({ amount: 900, revision: 2 });
  });

  it('业务失败保留条目并安排退避，不丢弃', async () => {
    const db = createDb();
    const row = await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'create', plan_id: 'p1', payload: {} });
    const transport = fakeTransport({
      push: async (mutations) => ({
        results: mutations.map((mutation) => ({
          client_mutation_id: mutation.client_mutation_id,
          status: 'failed' as const,
          message: '你不是该旅行的成员',
        })),
        server_cursor: 'c1',
      }),
    });

    const summary = await new SyncEngine({ db, transport, getOwnerUserId: () => OWNER }).flush();
    expect(summary.failed).toBe(1);
    const stored = await db.outbox.get(row.client_mutation_id);
    expect(stored?.state).toBe('pending');
    expect(stored?.attempts).toBe(1);
    expect(stored?.last_error).toBe('你不是该旅行的成员');
    expect(stored).toBeDefined();
    expect((stored?.next_attempt_at ?? '') > (stored?.created_at ?? '')).toBe(true);
  });

  it('服务端漏回某条结果时，该条按失败处理并保留', async () => {
    const db = createDb();
    await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'create', plan_id: 'p1', payload: {} });
    const transport = fakeTransport({
      push: async () => ({ results: [], server_cursor: 'c1' }),
    });

    const summary = await new SyncEngine({ db, transport, getOwnerUserId: () => OWNER }).flush();
    expect(summary.failed).toBe(1);
    expect(await db.outbox.count()).toBe(1);
  });

  it('网络异常整批中止：条目全部保留、attempts +1、aborted = true', async () => {
    const db = createDb();
    await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'create', plan_id: 'p1', payload: {} });
    await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'create', plan_id: 'p1', payload: {} });
    const transport = fakeTransport({
      push: async () => {
        throw new Error('无法连接后端');
      },
    });

    const summary = await new SyncEngine({ db, transport, getOwnerUserId: () => OWNER }).flush();
    expect(summary.aborted).toBe(true);
    expect(summary.abort_reason).toContain('无法连接后端');
    const rows = await listRows(db);
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.attempts === 1 && row.state === 'pending')).toBe(true);
  });

  it('重试时幂等键不变（服务端才能识别为同一条）', async () => {
    const db = createDb();
    const c = clock();
    const row = await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'create', plan_id: 'p1', payload: {} }, c.now);

    let attempt = 0;
    const transport = fakeTransport({
      push: async (mutations) => {
        attempt += 1;
        if (attempt === 1) throw new Error('offline');
        return {
          results: mutations.map((mutation) => ({
            client_mutation_id: mutation.client_mutation_id,
            status: 'applied' as const,
          })),
          server_cursor: 'c1',
        };
      },
    });

    const engine = new SyncEngine({ db, transport, getOwnerUserId: () => OWNER, now: c.now, random: () => 0 });
    await engine.flush();
    c.advance(60_000);
    await engine.flush();

    expect(transport.calls).toHaveLength(2);
    expect(transport.calls[0][0].client_mutation_id).toBe(row.client_mutation_id);
    expect(transport.calls[1][0].client_mutation_id).toBe(row.client_mutation_id);
    expect(await db.outbox.count()).toBe(0);
  });

  it('并发 flush 串行化：不会把同一批条目推两次', async () => {
    const db = createDb();
    await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'create', plan_id: 'p1', payload: {} });
    const transport = fakeTransport({
      push: async (mutations) => ({
        results: mutations.map((mutation) => ({
          client_mutation_id: mutation.client_mutation_id,
          status: 'applied' as const,
        })),
        server_cursor: 'c1',
      }),
    });

    const engine = new SyncEngine({ db, transport, getOwnerUserId: () => OWNER });
    await Promise.all([engine.flush(), engine.flush(), engine.flush()]);
    expect(transport.calls).toHaveLength(1);
  });

  it('只推当前登录用户的条目：换账号后不得推上一个账号的账', async () => {
    const db = createDb();
    // A 记的账还没同步就退出了
    await enqueue(db, { owner_user_id: 'user-a', entity: 'expense', op: 'create', plan_id: 'p1', payload: {} });
    // B 登录后触发同步
    await enqueue(db, { owner_user_id: 'user-b', entity: 'expense', op: 'create', plan_id: 'p1', payload: {} });

    const transport = fakeTransport({
      push: async (mutations) => ({
        results: mutations.map((mutation) => ({
          client_mutation_id: mutation.client_mutation_id,
          status: 'applied' as const,
        })),
        server_cursor: 'c1',
      }),
    });

    await new SyncEngine({ db, transport, getOwnerUserId: () => 'user-b' }).flush();

    expect(transport.calls).toHaveLength(1);
    const pushed = transport.calls[0];
    expect(pushed).toHaveLength(1);
    expect(pushed[0].plan_id).toBe('p1');
    // A 的条目必须还在队列里，等 A 重新登录
    const remaining = await listRows(db);
    expect(remaining.map((row) => row.owner_user_id)).toEqual(['user-a']);
  });

  it('未登录时既不发请求，也不动队列', async () => {
    const db = createDb();
    await enqueue(db, { owner_user_id: 'user-a', entity: 'expense', op: 'create', plan_id: 'p1', payload: {} });
    const transport = fakeTransport({});

    const summary = await new SyncEngine({ db, transport, getOwnerUserId: () => null }).flush();
    expect(summary.attempted).toBe(0);
    expect(transport.calls).toHaveLength(0);
    expect(await db.outbox.count()).toBe(1);
  });

  it('空队列不发请求', async () => {
    const db = createDb();
    const transport = fakeTransport({});
    const summary = await new SyncEngine({ db, transport, getOwnerUserId: () => OWNER }).flush();
    expect(summary.attempted).toBe(0);
    expect(transport.calls).toHaveLength(0);
  });
});

describe('同步引擎 pull', () => {
  it('拉取后更新游标并返回变更', async () => {
    const db = createDb();
    const transport = fakeTransport({
      pull: async (since) => {
        expect(since).toBe('');
        return {
          changes: [
            { entity: 'expense', id: 'e1', op: 'upsert', rev: 2, updated_at: '2026-12-12T01:00:00.000Z', payload: {} },
          ],
          server_cursor: '2026-12-12T01:00:00.000Z',
        };
      },
    });

    const changes = await new SyncEngine({ db, transport, getOwnerUserId: () => OWNER }).pull('p1');
    expect(changes).toHaveLength(1);
    // 游标键 = 前缀 + **服务端作用域** + 用户 id（换服务端不会串游标），
    // 因此这里用 `cursorKeyFor` 而不是硬拼字符串。
    expect(window.localStorage.getItem(cursorKeyFor(OWNER))).toBe('2026-12-12T01:00:00.000Z');
  });

  it('拉取失败不抛异常，只记状态', async () => {
    const db = createDb();
    const transport = fakeTransport({
      pull: async () => {
        throw new Error('offline');
      },
    });

    const engine = new SyncEngine({ db, transport, getOwnerUserId: () => OWNER });
    await expect(engine.pull()).resolves.toEqual([]);
    const status = await engine.getStatus();
    expect(status.last_error).toContain('offline');
  });
});

describe('待同步账单投影（overlay）', () => {
  it('把队列里的创建投影成可展示账单，份额来自共享包 splitEqual', async () => {
    const db = createDb();
    const row = await enqueue(db, { owner_user_id: OWNER,
      entity: 'expense',
      op: 'create',
      plan_id: 'p1',
      payload: {
        amount: 10_000,
        occurred_on: '2027-01-20',
        category: '餐饮',
        payment_method: '微信',
        payer_id: 'm1',
        unit_basis: 'per_group',
        participants: ['m1', 'm2', 'm3'],
      },
    });

    const expense = expenseFromOutboxRow(row);
    expect(expense).not.toBeNull();
    expect(expense!.id).toBe(pendingExpenseId(row.client_mutation_id));
    expect(isPendingExpenseId(expense!.id)).toBe(true);
    // 10000 分三人均分：3334 / 3333 / 3333（余数按固定顺序 +1）
    const shares = Object.values(expense!.shares);
    expect(shares.reduce((sum, value) => sum + value, 0)).toBe(10_000);
    expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(1);
  });

  it('只投影「创建」，更新/删除不乐观展示（避免鬼影）', async () => {
    const db = createDb();
    const row = await enqueue(db, { owner_user_id: OWNER, entity: 'expense', op: 'delete', plan_id: 'p1', payload: { id: 'e1' } });
    expect(expenseFromOutboxRow(row)).toBeNull();
  });

  it('金额非安全整数时拒绝投影', async () => {
    const db = createDb();
    const row = await enqueue(db, { owner_user_id: OWNER,
      entity: 'expense',
      op: 'create',
      plan_id: 'p1',
      payload: { amount: Number.MAX_SAFE_INTEGER + 2, participants: ['m1'] },
    });
    expect(expenseFromOutboxRow(row)).toBeNull();
  });
});
