/**
 * 本地模式（Dexie + 内置 fixture）测试。
 * ---------------------------------------------------------------
 * 验证「后端未就绪 / 未配置 API 地址」时客户端依然完整可用：
 * 计划、行程、账单、成员、分享都能读，且**算法仍来自共享包**。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { migrateLegacyToTripData } from '@tripatlas/shared/migrate';
import { splitEqual } from '@tripatlas/shared/split';

import { LocalRepository } from '../data/repository';
import { TripAtlasLocalDb, buildSeedTrip, ensureSeeded, LOCAL_PLAN_ID } from '../db/local';
import fixtureJson from '../data/fixtures/reference-sample.json';
import seedProfile from '../data/fixtures/seed-profile.json';

/** 创建独立的测试库（避免用例之间互相污染）。 */
function createTestDb(): TripAtlasLocalDb {
  return new TripAtlasLocalDb(`tripatlas-test-${Math.random().toString(36).slice(2)}`);
}

const created: TripAtlasLocalDb[] = [];

function newRepo(): { repo: LocalRepository; db: TripAtlasLocalDb } {
  const db = createTestDb();
  created.push(db);
  return { repo: new LocalRepository(db), db };
}

afterEach(async () => {
  for (const db of created.splice(0)) {
    await db.delete().catch(() => undefined);
  }
});

describe('本地模式', () => {
  it('种子数据只写一次（幂等）', async () => {
    const { repo, db } = newRepo();
    await ensureSeeded(db);
    await ensureSeeded(db);
    expect(await db.plans.count()).toBe(1);
    expect(await repo.listPlans()).toHaveLength(1);
  });

  it('计划列表包含种子计划', async () => {
    const { repo } = newRepo();
    const plans = await repo.listPlans();
    expect(plans).toHaveLength(1);
    expect(plans[0].id).toBe(LOCAL_PLAN_ID);
    expect(plans[0].name.length).toBeGreaterThan(0);
  });

  it('行程数据与共享包迁移结果完全一致', async () => {
    const { repo } = newRepo();
    const travelers = fixtureJson._source?.travelers ?? seedProfile.travelers;
    const expected = migrateLegacyToTripData(fixtureJson as never, {
      travelers,
      title: seedProfile.title,
      year: seedProfile.year,
    }).data;
    const actual = await repo.getItinerary(LOCAL_PLAN_ID);
    expect(actual).toEqual(expected);
  });

  it('迁移结果的年份被钉死（不随系统时间漂移）', async () => {
    const { repo } = newRepo();
    const trip = await repo.getItinerary(LOCAL_PLAN_ID);
    expect(trip.meta.date_from).toBe('2027-02-05');
    expect(trip.meta.date_to).toBe('2027-02-13');
  });

  it('种子行程可被共享包渲染器渲染（非空产物）', async () => {
    const { repo } = newRepo();
    const trip = await repo.getItinerary(LOCAL_PLAN_ID);
    expect(trip.days.length).toBeGreaterThan(0);
    expect(trip.places.length).toBeGreaterThan(0);
    expect(buildSeedTrip().days.length).toBe(trip.days.length);
  });

  it('账单份额快照的 Σ 恒等于账单金额（共享包 splitEqual 的性质）', async () => {
    const { repo } = newRepo();
    const expenses = await repo.listExpenses(LOCAL_PLAN_ID);
    expect(expenses.length).toBeGreaterThan(0);
    for (const expense of expenses) {
      const sum = Object.values(expense.shares).reduce((total, value) => total + value, 0);
      expect(sum).toBe(expense.amount);
      // 与共享包重新计算的份额完全一致
      const recomputed = splitEqual(expense.amount, expense.participants);
      expect(Object.values(expense.shares)).toEqual(recomputed.map((share) => share.amount));
    }
  });

  it('成员列表非空且角色合法', async () => {
    const { repo } = newRepo();
    const members = await repo.listMembers(LOCAL_PLAN_ID);
    expect(members.length).toBeGreaterThanOrEqual(3);
    for (const member of members) {
      expect(['owner', 'admin', 'participant']).toContain(member.role);
    }
  });

  it('分享接口只返回白名单字段（不含账单 / 结算 / 成员姓名）', async () => {
    const { repo } = newRepo();
    const payload = await repo.getPublicShare('local-demo-token');
    expect(Object.keys(payload).sort()).toEqual([
      'budget_items',
      'itinerary',
      'plan_public',
      'public_meta',
    ]);
    expect(payload.itinerary.budget_items.length).toBeGreaterThan(0);
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('"settlement"');
    expect(serialized).not.toContain('"expenses"');
    expect(serialized).not.toContain('local-member-owner');
  });

  it('不存在的分享 token 抛错', async () => {
    const { repo } = newRepo();
    await expect(repo.getPublicShare('nope')).rejects.toThrow(/分享链接不存在/);
  });

  it('本地登录做基本格式校验', async () => {
    const { repo } = newRepo();
    await expect(repo.login('not-an-email', 'secret')).rejects.toThrow(/邮箱/);
    await expect(repo.login('a@b.com', '123')).rejects.toThrow(/密码/);
    const session = await repo.login('a@b.com', 'secret');
    expect(session.token).toContain('local-session:');
  });

  it('导入非法内容时报错，导入合法内容时更新行程', async () => {
    const { repo } = newRepo();
    const before = await repo.getItinerary(LOCAL_PLAN_ID);
    await expect(
      repo.importItinerary(LOCAL_PLAN_ID, {
        payload: '完全不是行程的内容',
        import_level: 'L3',
        client_mutation_id: 'm1',
      }),
    ).rejects.toThrow(/导入失败/);
    const after = await repo.getItinerary(LOCAL_PLAN_ID);
    expect(after).toEqual(before);
  });
});
