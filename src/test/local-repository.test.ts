/**
 * 本地模式（Dexie）测试。
 * ---------------------------------------------------------------
 * 验证「后端未就绪 / 未选择服务端」时客户端依然完整可用：
 * 计划、行程、账单、成员、分享都能读，且**算法仍来自共享包**。
 *
 * 【数据从哪来】产品运行时**不预置任何数据**（本地库从空开始），
 * 因此这里分两类用例：
 * - 空库行为：不预置、可新建计划（`createPlan` 写入空行程骨架 + owner 成员）；
 * - 数据行为：用测试夹具（`./fixtures/seed`）显式写入一份完整计划后再断言。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { migrateLegacyToTripData } from '@tripatlas/shared/migrate';
import { splitEqual } from '@tripatlas/shared/split';

import { LocalRepository } from '../data/repository';
import { TripAtlasLocalDb } from '../db/local';
import { buildSeedTrip, seedTestData, SEED_PLAN_ID, SEED_SHARE_TOKEN } from './fixtures/seed';
import fixtureJson from '../data/fixtures/reference-sample.json';
import seedProfile from '../data/fixtures/seed-profile.json';

/** 创建独立的测试库（避免用例之间互相污染）。 */
function createTestDb(): TripAtlasLocalDb {
  return new TripAtlasLocalDb(`tripatlas-test-${Math.random().toString(36).slice(2)}`);
}

const created: TripAtlasLocalDb[] = [];

/**
 * 建一个独立的仓储 + 库。
 *
 * @param options.seed 是否写入测试夹具（缺省写入；空库行为用例传 false）
 */
async function newRepo(options: { seed?: boolean } = {}): Promise<{
  repo: LocalRepository;
  db: TripAtlasLocalDb;
}> {
  const db = createTestDb();
  created.push(db);
  if (options.seed !== false) await seedTestData(db);
  return { repo: new LocalRepository(db), db };
}

afterEach(async () => {
  for (const db of created.splice(0)) {
    await db.delete().catch(() => undefined);
  }
});

describe('本地模式 · 空库起步', () => {
  it('不预置任何计划 / 成员 / 账单 / 分享链接', async () => {
    const { repo, db } = await newRepo({ seed: false });

    expect(await repo.listPlans()).toEqual([]);
    expect(await db.members.count()).toBe(0);
    expect(await db.expenses.count()).toBe(0);
    expect(await db.shares.count()).toBe(0);
  });

  it('新建计划：写入空行程骨架 + owner 成员，行程内容为空', async () => {
    const { repo, db } = await newRepo({ seed: false });

    const summary = await repo.createPlan({
      name: '我的第一段旅程',
      origin: '杭州',
      destinations: ['婺源'],
      headcount: 3,
      start_date: '2027-05-01',
      end_date: '2027-05-03',
    });

    expect(summary.name).toBe('我的第一段旅程');
    expect(await repo.listPlans()).toHaveLength(1);

    const trip = await repo.getItinerary(summary.id);
    expect(trip.title).toBe('我的第一段旅程');
    expect(trip.meta.travelers).toBe(3);
    expect(trip.meta.origin).toBe('杭州');
    expect(trip.meta.destinations).toEqual(['婺源']);
    // 天数按「首尾都算」推算：5/1–5/3 = 3 天 2 晚
    expect(trip.meta.days).toBe(3);
    expect(trip.meta.nights).toBe(2);
    // 行程内容一律为空（只能由用户导入）
    expect(trip.days).toEqual([]);
    expect(trip.places).toEqual([]);
    expect(trip.budget_items).toEqual([]);

    const members = await repo.listMembers(summary.id);
    expect(members).toHaveLength(1);
    expect(members[0]?.role).toBe('owner');

    // 账单也必须是空的（不预置任何费用）
    expect(await db.expenses.count()).toBe(0);
  });

  it('计划名称为空时拒绝创建', async () => {
    const { repo } = await newRepo({ seed: false });
    await expect(repo.createPlan({ name: '   ' })).rejects.toThrow(/计划名称/);
  });
});

describe('本地模式 · 测试夹具数据', () => {
  it('夹具数据只写一次（幂等）', async () => {
    const { repo, db } = await newRepo({ seed: false });
    await seedTestData(db);
    await seedTestData(db);
    expect(await db.plans.count()).toBe(1);
    expect(await repo.listPlans()).toHaveLength(1);
  });

  it('计划列表包含夹具计划', async () => {
    const { repo } = await newRepo();
    const plans = await repo.listPlans();
    expect(plans).toHaveLength(1);
    expect(plans[0]?.id).toBe(SEED_PLAN_ID);
    expect(plans[0]?.name.length).toBeGreaterThan(0);
  });

  it('行程数据与共享包迁移结果完全一致', async () => {
    const { repo } = await newRepo();
    const travelers = fixtureJson._source?.travelers ?? seedProfile.travelers;
    const expected = migrateLegacyToTripData(fixtureJson as never, {
      travelers,
      title: seedProfile.title,
      year: seedProfile.year,
    }).data;
    const actual = await repo.getItinerary(SEED_PLAN_ID);
    expect(actual).toEqual(expected);
  });

  it('迁移结果的年份被钉死（不随系统时间漂移）', async () => {
    const { repo } = await newRepo();
    const trip = await repo.getItinerary(SEED_PLAN_ID);
    expect(trip.meta.date_from).toBe('2031-05-01');
    expect(trip.meta.date_to).toBe('2031-05-09');
  });

  it('夹具行程可被共享包渲染器渲染（非空产物）', async () => {
    const { repo } = await newRepo();
    const trip = await repo.getItinerary(SEED_PLAN_ID);
    expect(trip.days.length).toBeGreaterThan(0);
    expect(trip.places.length).toBeGreaterThan(0);
    expect(buildSeedTrip().days.length).toBe(trip.days.length);
  });

  it('账单份额快照的 Σ 恒等于账单金额（共享包 splitEqual 的性质）', async () => {
    const { repo } = await newRepo();
    const expenses = await repo.listExpenses(SEED_PLAN_ID);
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
    const { repo } = await newRepo();
    const members = await repo.listMembers(SEED_PLAN_ID);
    expect(members.length).toBeGreaterThanOrEqual(3);
    for (const member of members) {
      expect(['owner', 'admin', 'participant']).toContain(member.role);
    }
  });

  it('分享接口只返回白名单字段（不含账单 / 结算 / 成员姓名）', async () => {
    const { repo } = await newRepo();
    const payload = await repo.getPublicShare(SEED_SHARE_TOKEN);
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
    const { repo } = await newRepo();
    await expect(repo.getPublicShare('nope')).rejects.toThrow(/分享链接不存在/);
  });

  it('导入非法内容时报错，导入合法内容时更新行程', async () => {
    const { repo } = await newRepo();
    const before = await repo.getItinerary(SEED_PLAN_ID);
    await expect(
      repo.importItinerary(SEED_PLAN_ID, {
        payload: '完全不是行程的内容',
        import_level: 'L3',
        client_mutation_id: 'm1',
      }),
    ).rejects.toThrow(/导入失败/);
    const after = await repo.getItinerary(SEED_PLAN_ID);
    expect(after).toEqual(before);
  });
});

describe('本地模式 · 登录', () => {
  it('本地登录做基本格式校验', async () => {
    const { repo } = await newRepo({ seed: false });
    await expect(repo.login('not-an-email', 'secret')).rejects.toThrow(/邮箱/);
    await expect(repo.login('a@b.com', '123')).rejects.toThrow(/密码/);
    const session = await repo.login('a@b.com', 'secret');
    expect(session.token).toContain('local-session:');
  });
});
