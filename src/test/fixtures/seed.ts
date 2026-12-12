/**
 * 测试夹具：一份完整的本地计划（**仅测试使用**）。
 * ---------------------------------------------------------------
 * 【为什么放在 test 下】产品运行时**不预置任何数据**：本地库从空开始，
 * 计划由用户自己新建。但「本地仓储 / 合并 / 渲染」这些用例需要一份
 * 结构完整、金额已算好的数据来断言，因此把这份夹具留在测试目录里。
 *
 * 【红线】本文件**只能被 `src/test/**` 引用**；`src/db`、`src/data`、
 * `src/pages` 等运行时代码一律不得 import 它（否则演示数据又回到了产品里）。
 *
 * 【原则】
 * - 行程数据来自**共享包的迁移器**（`@tripatlas/shared/migrate`），
 *   输入是仓库内的参考样例（旧格式 8 对象）—— 与回归基线同一份数据；
 * - 账单份额一律用共享包 `@tripatlas/shared/split` 的 `splitEqual` 生成，
 *   测试里不自己算钱。
 */
import type { Expense, Member, ShareLink, TripData } from '@tripatlas/shared/types';
import { migrateLegacyToTripData, type LegacyBundle } from '@tripatlas/shared/migrate';
import { splitEqual } from '@tripatlas/shared/split';

import legacyFixtureJson from '../../data/fixtures/reference-sample.json';
import seedProfile from '../../data/fixtures/seed-profile.json';
import type { TripAtlasLocalDb } from '../../db/local';

/** 内置参考 fixture（旧格式 8 对象）。 */
export const LEGACY_FIXTURE = legacyFixtureJson as unknown as LegacyBundle;

/** 夹具计划 id。 */
export const SEED_PLAN_ID = 'local-seed-plan';

/** 夹具分享 token。 */
export const SEED_SHARE_TOKEN = 'local-seed-token';

/** 夹具成员 id（顺序即余数分配顺序）。 */
const MEMBER_IDS = ['local-member-owner', 'local-member-a', 'local-member-b'] as const;

/** 夹具行程的标题（与平台仓 Web 端的参考行程保持一致）。 */
export const SEED_TRIP_TITLE = seedProfile.title;

/** 夹具计划的标题（与平台仓 Web 端的参考行程保持一致）。 */
export const SEED_PLAN_TITLE = seedProfile.planTitle;

/** 夹具行程的年份。**
 *
 * 【必须显式指定】迁移器的 `year` 缺省值是**当前年份**（`new Date().getFullYear()`），
 * 而参考样例的日期只有「月/日」。若不钉死年份，迁移结果会随系统时间漂移，
 * 导致客户端与 Web 端的 TripData 不一致 → 跨仓视觉门禁误报。
 * 平台仓的 Web 端固定用 2027，这里必须一致。
 */
export const SEED_TRIP_YEAR = seedProfile.year;

/**
 * 由旧格式 fixture 迁移出夹具行程。
 *
 * 迁移逻辑来自 `@tripatlas/shared/migrate`（**唯一实现**），本仓不重写。
 */
export function buildSeedTrip(): TripData {
  const travelers = legacyFixtureJson._source?.travelers ?? seedProfile.travelers;
  return migrateLegacyToTripData(LEGACY_FIXTURE, {
    travelers,
    title: SEED_TRIP_TITLE,
    year: SEED_TRIP_YEAR,
  }).data;
}

/** 生成一条夹具账单（份额快照用共享包的 `splitEqual`）。 */
function buildSeedExpense(input: {
  id: string;
  occurred_on: string;
  category: Expense['category'];
  payment_method: Expense['payment_method'];
  payer_id: string;
  amount: number;
  unit_basis: Expense['unit_basis'];
  unit_price?: number;
  quantity?: number;
  participants: readonly string[];
  note?: string;
}): Expense {
  const shares = splitEqual(input.amount, input.participants, MEMBER_IDS);
  const shareMap: Record<string, number> = {};
  for (const share of shares) shareMap[share.member_id] = share.amount;
  return {
    id: input.id,
    occurred_on: input.occurred_on,
    phase_auto: true,
    category: input.category,
    payment_method: input.payment_method,
    payer_id: input.payer_id,
    amount: input.amount,
    currency: 'CNY',
    unit_basis: input.unit_basis,
    ...(input.unit_price !== undefined ? { unit_price: input.unit_price } : {}),
    ...(input.quantity !== undefined ? { quantity: input.quantity } : {}),
    split_mode: 'equal',
    participants: [...input.participants],
    shares: shareMap,
    ...(input.note ? { note: input.note } : {}),
  };
}

/** 夹具时间戳（固定值，保证多次运行结果一致）。 */
const SEED_TIME = '2026-12-01T00:00:00.000Z';

/**
 * 写入夹具数据（幂等：已有数据时直接返回）。
 *
 * @param db 本地数据库实例
 */
export async function seedTestData(db: TripAtlasLocalDb): Promise<void> {
  const existing = await db.plans.get(SEED_PLAN_ID);
  if (existing) return;

  const trip = buildSeedTrip();
  const travelers = trip.meta.travelers;

  const members: Member[] = [
    {
      id: MEMBER_IDS[0],
      user_id: 'local-user-owner',
      plan_id: SEED_PLAN_ID,
      display_name: '张三（我）',
      role: 'owner',
      contact: 'none',
      joined_at: SEED_TIME,
      status: 'active',
    },
    {
      id: MEMBER_IDS[1],
      user_id: 'local-user-a',
      plan_id: SEED_PLAN_ID,
      display_name: '李四',
      role: 'admin',
      contact: 'none',
      joined_at: SEED_TIME,
      status: 'active',
    },
    {
      id: MEMBER_IDS[2],
      user_id: 'local-user-b',
      plan_id: SEED_PLAN_ID,
      display_name: '王五',
      role: 'participant',
      contact: 'none',
      joined_at: SEED_TIME,
      status: 'active',
    },
  ];

  const all = [...MEMBER_IDS];
  const expenses: Expense[] = [
    buildSeedExpense({
      id: 'local-expense-stay',
      occurred_on: '2027-01-20',
      category: '住宿',
      payment_method: '银行卡',
      payer_id: MEMBER_IDS[0],
      amount: 120000,
      unit_basis: 'per_group',
      unit_price: 120000,
      quantity: 1,
      participants: all,
      note: '整间房，不按人数分摊',
    }),
    buildSeedExpense({
      id: 'local-expense-air',
      occurred_on: '2027-01-20',
      category: '交通',
      payment_method: '微信',
      payer_id: MEMBER_IDS[1],
      amount: 340000,
      unit_basis: 'per_person',
      unit_price: 113334,
      quantity: 3,
      participants: all,
      note: '往返机票 ×3 人',
    }),
    buildSeedExpense({
      id: 'local-expense-meal',
      occurred_on: '2027-01-21',
      category: '餐饮',
      payment_method: '支付宝',
      payer_id: MEMBER_IDS[2],
      amount: 25800,
      unit_basis: 'per_person',
      unit_price: 8600,
      quantity: 3,
      participants: all,
    }),
    buildSeedExpense({
      id: 'local-expense-ticket',
      occurred_on: '2027-01-21',
      category: '门票',
      payment_method: '现金',
      payer_id: MEMBER_IDS[0],
      amount: 9600,
      unit_basis: 'per_person',
      unit_price: 4800,
      quantity: 2,
      participants: [MEMBER_IDS[0], MEMBER_IDS[1]],
      note: '同行人 B 未参与，份额不进入团队结算',
    }),
  ];

  const shareLink: ShareLink = {
    id: 'local-share',
    token: SEED_SHARE_TOKEN,
    plan_id: SEED_PLAN_ID,
    include_budget: true,
    show_members: false,
    include_notes: true,
    revoked: false,
    created_by: MEMBER_IDS[0],
  };

  await db.transaction(
    'rw',
    [db.plans, db.members, db.expenses, db.shares],
    async () => {
      await db.plans.put({
        id: SEED_PLAN_ID,
        name: SEED_PLAN_TITLE,
        subtitle: trip.subtitle,
        origin: trip.meta.origin,
        destinations: trip.meta.destinations,
        headcount: travelers,
        status: 'active',
        created_at: SEED_TIME,
        updated_at: SEED_TIME,
        capabilities: ['C01', 'C02', 'C03', 'C05', 'C08', 'C10', 'C12', 'C13'],
        itinerary: trip,
      });
      for (const member of members) {
        await db.members.put({ id: member.id, plan_id: SEED_PLAN_ID, member });
      }
      for (const expense of expenses) {
        await db.expenses.put({ id: expense.id, plan_id: SEED_PLAN_ID, expense });
      }
      await db.shares.put({
        id: shareLink.id,
        plan_id: SEED_PLAN_ID,
        token: shareLink.token,
        link: shareLink,
      });
    },
  );
}
