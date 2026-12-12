/**
 * 本地数据合并测试。
 * ---------------------------------------------------------------
 * 合并是「本地记账」与「服务端账本」之间唯一的桥。这里验证四件事：
 * 1. 只处理**未处理**的本地账单（幂等：合并过的不再入队）；
 * 2. 成员 id 必须**映射**成目标计划的成员（否则服务端会拒绝 / 过滤）；
 * 3. 映射不到时落到「当前账号」，而不是整笔丢弃；
 * 4. 「不合并」也要留痕，否则每次进列表都再提示一遍。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { TripAtlasLocalDb } from '../db/local';
import { seedTestData } from './fixtures/seed';
import { clearExpenseCache } from '../sync';
import {
  countMergeCandidates,
  listLocalMembers,
  listMergeCandidates,
  mergeLocalExpenses,
  skipLocalExpenses,
  suggestMemberMapping,
} from '../sync/merge';

const TARGET_PLAN = 'remote-plan-1';

/** 创建独立的测试库（避免用例之间互相污染）。 */
function createTestDb(): TripAtlasLocalDb {
  return new TripAtlasLocalDb(`tripatlas-merge-${Math.random().toString(36).slice(2)}`);
}

const created: TripAtlasLocalDb[] = [];

async function seededDb(): Promise<TripAtlasLocalDb> {
  const db = createTestDb();
  created.push(db);
  await seedTestData(db);
  return db;
}

afterEach(async () => {
  for (const db of created.splice(0)) {
    await db.delete().catch(() => undefined);
  }
});

/** 目标计划的成员（id 与本地完全不同，模拟服务端）。 */
const REMOTE_MEMBERS = [
  { id: 'remote-member-owner', display_name: '张三（我）' },
  { id: 'remote-member-a', display_name: '李四' },
  { id: 'remote-member-b', display_name: '王五' },
];

describe('待合并数据', () => {
  it('种子账单全部算作待合并', async () => {
    const db = await seededDb();
    expect(await countMergeCandidates(db)).toBe(4);
    const candidates = await listMergeCandidates(db);
    expect(candidates[0].occurred_on <= candidates[candidates.length - 1].occurred_on).toBe(true);
  });

  it('本地成员可读取（映射的左侧）', async () => {
    const db = await seededDb();
    const members = await listLocalMembers(db);
    // Dexie 按主键（id）返回，顺序不代表业务含义，这里只校验集合
    expect(members.map((member) => member.display_name).sort()).toEqual(
      ['张三（我）', '李四', '王五'].sort(),
    );
  });

  it('按展示名给出映射建议', async () => {
    const db = await seededDb();
    const local = await listLocalMembers(db);
    const mapping = suggestMemberMapping(local, REMOTE_MEMBERS);
    expect(mapping['local-member-owner']).toBe('remote-member-owner');
    expect(mapping['local-member-a']).toBe('remote-member-a');
    expect(mapping['local-member-b']).toBe('remote-member-b');
  });
});

describe('合并', () => {
  it('选中账单入队到目标计划，并标记已合并', async () => {
    const db = await seededDb();
    const candidates = await listMergeCandidates(db);
    const ids = candidates.slice(0, 2).map((candidate) => candidate.id);
    const mapping = suggestMemberMapping(await listLocalMembers(db), REMOTE_MEMBERS);

    const outcome = await mergeLocalExpenses({
      db,
      ownerUserId: 'user-1',
      targetPlanId: TARGET_PLAN,
      expenseIds: ids,
      memberMap: mapping,
      fallbackMemberId: 'remote-member-owner',
    });

    expect(outcome).toEqual({ enqueued: 2, skipped: 0 });

    const queued = await db.outbox.toArray();
    expect(queued).toHaveLength(2);
    for (const row of queued) {
      expect(row.owner_user_id).toBe('user-1');
      expect(row.entity).toBe('expense');
      expect(row.op).toBe('create');
      expect(row.plan_id).toBe(TARGET_PLAN);
      expect(row.payload['plan_id']).toBe(TARGET_PLAN);
      // 参与者必须是**目标计划**的成员 id
      const participants = row.payload['participants'] as string[];
      expect(participants.length).toBeGreaterThan(0);
      for (const id of participants) expect(id.startsWith('remote-member-')).toBe(true);
      expect(String(row.payload['payer_id']).startsWith('remote-member-')).toBe(true);
    }

    // 已合并的行不再出现在待合并列表里
    expect(await countMergeCandidates(db)).toBe(2);
    const row = await db.expenses.get(ids[0]);
    expect(row?.merge_state).toBe('merged');
    expect(row?.merged_plan_id).toBe(TARGET_PLAN);
  });

  it('映射不到成员时落到兜底成员，而不是丢账', async () => {
    const db = await seededDb();
    const candidates = await listMergeCandidates(db);
    const target = candidates.find((candidate) => candidate.participants.length === 2) ?? candidates[0];

    const outcome = await mergeLocalExpenses({
      db,
      ownerUserId: 'user-1',
      targetPlanId: TARGET_PLAN,
      expenseIds: [target.id],
      memberMap: {},
      fallbackMemberId: 'remote-member-owner',
    });

    expect(outcome.enqueued).toBe(1);
    const [row] = await db.outbox.toArray();
    expect(row.payload['payer_id']).toBe('remote-member-owner');
    expect(row.payload['participants']).toEqual(['remote-member-owner']);
  });

  it('重复合并同一批不会产生第二条队列项', async () => {
    const db = await seededDb();
    const candidates = await listMergeCandidates(db);
    const ids = [candidates[0].id];
    const options = {
      db,
      ownerUserId: 'user-1',
      targetPlanId: TARGET_PLAN,
      expenseIds: ids,
      memberMap: {},
      fallbackMemberId: 'remote-member-owner',
    };

    await mergeLocalExpenses(options);
    const second = await mergeLocalExpenses(options);

    expect(second).toEqual({ enqueued: 0, skipped: 1 });
    expect(await db.outbox.count()).toBe(1);
  });

  it('「不合并」也会留痕，之后不再提示', async () => {
    const db = await seededDb();
    const candidates = await listMergeCandidates(db);

    const marked = await skipLocalExpenses(
      candidates.map((candidate) => candidate.id),
      db,
    );

    expect(marked).toBe(4);
    expect(await countMergeCandidates(db)).toBe(0);
    expect(await db.outbox.count()).toBe(0);
  });
});

describe('与服务端缓存共存（同一张表）', () => {
  /** 往库里塞一条「服务端账单的离线缓存」。 */
  async function putCacheRow(db: TripAtlasLocalDb, id: string): Promise<void> {
    await db.expenses.put({
      id,
      plan_id: TARGET_PLAN,
      origin: 'cache',
      expense: {
        id,
        occurred_on: '2027-02-01',
        phase_auto: true,
        category: '餐饮',
        payment_method: '现金',
        payer_id: 'remote-member-owner',
        amount: 1000,
        currency: 'CNY',
        unit_basis: 'per_person',
        split_mode: 'equal',
        participants: ['remote-member-owner'],
        shares: { 'remote-member-owner': 1000 },
      },
    });
  }

  it('缓存行不算待合并（否则会把服务端的账再创建一遍）', async () => {
    const db = await seededDb();
    await putCacheRow(db, 'remote-expense-1');

    const candidates = await listMergeCandidates(db);
    expect(candidates.map((candidate) => candidate.id)).not.toContain('remote-expense-1');
    expect(await countMergeCandidates(db)).toBe(4);
  });

  it('即使被显式点名，缓存行也不会入队', async () => {
    const db = await seededDb();
    await putCacheRow(db, 'remote-expense-1');

    const outcome = await mergeLocalExpenses({
      db,
      ownerUserId: 'user-1',
      targetPlanId: TARGET_PLAN,
      expenseIds: ['remote-expense-1'],
      memberMap: {},
      fallbackMemberId: 'remote-member-owner',
    });

    expect(outcome).toEqual({ enqueued: 0, skipped: 1 });
    expect(await db.outbox.count()).toBe(0);
  });

  it('登出清理只删缓存，本地自记账必须存活', async () => {
    const db = await seededDb();
    await putCacheRow(db, 'remote-expense-1');

    await clearExpenseCache(db);

    expect(await db.expenses.get('remote-expense-1')).toBeUndefined();
    expect(await countMergeCandidates(db)).toBe(4);
  });

  it('映射值为空串时落到兜底成员（不能变成空 payer_id）', async () => {
    const db = await seededDb();
    const candidates = await listMergeCandidates(db);

    const outcome = await mergeLocalExpenses({
      db,
      ownerUserId: 'user-1',
      targetPlanId: TARGET_PLAN,
      expenseIds: [candidates[0].id],
      // 下拉选「不映射」时 UI 传的是空串
      memberMap: {
        'local-member-owner': '',
        'local-member-a': '',
        'local-member-b': '',
      },
      fallbackMemberId: 'remote-member-owner',
    });

    expect(outcome.enqueued).toBe(1);
    const [row] = await db.outbox.toArray();
    expect(row.payload['payer_id']).toBe('remote-member-owner');
    expect(row.payload['participants']).toEqual(['remote-member-owner']);
  });
});
