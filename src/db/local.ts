/**
 * 本地库（Dexie / IndexedDB）—— **本地模式的唯一存储**。
 * ---------------------------------------------------------------
 * 用途：未连接服务端（用户在登录页选择「跳过，本地使用」）、或后端未就绪时，
 * 客户端仍能完整运行（浏览行程 / 记账 / 团队 / 分享），数据落在设备本地。
 * 之后连接服务端登录时，本地账单可以被**合并**上去（见 `src/sync/merge.ts`）。
 *
 * 【边界】本文件**只做存储与种子数据**，不含任何金额/分摊/结算算法 ——
 * 种子账单的份额快照一律用 `@tripatlas/shared/split` 的 `splitEqual` 生成。
 */
import Dexie, { type Table } from 'dexie';
import type { Expense, Member, ShareLink, TripData } from '@tripatlas/shared/types';
import { migrateLegacyToTripData, type LegacyBundle } from '@tripatlas/shared/migrate';
import { splitEqual } from '@tripatlas/shared/split';

import legacyFixtureJson from '../data/fixtures/reference-sample.json';
import seedProfile from '../data/fixtures/seed-profile.json';
import type { OutboxRow } from '../sync/types';

/** 内置参考 fixture（旧格式 8 对象）。 */
export const LEGACY_FIXTURE = legacyFixtureJson as unknown as LegacyBundle;

/** 种子计划 id。 */
export const LOCAL_PLAN_ID = 'local-demo-plan';

/** 本地演示分享 token。 */
export const LOCAL_SHARE_TOKEN = 'local-demo-token';

/** 计划行。 */
export interface LocalPlanRow {
  id: string;
  name: string;
  subtitle: string;
  origin: string;
  destinations: string[];
  headcount: number;
  status: 'active' | 'archived';
  created_at: string;
  updated_at: string;
  capabilities: string[];
  itinerary: TripData;
}

/** 成员行。 */
export interface LocalMemberRow {
  id: string;
  plan_id: string;
  member: Member;
}

/** 账单行。 */
export interface LocalExpenseRow {
  id: string;
  plan_id: string;
  expense: Expense;
  /**
   * 数据来源（**区分「本地自记」与「服务端缓存」**）。
   *
   * - `local`（缺省，含历史数据）：用户在本地模式记的账 —— 需要合并；
   * - `cache`：远端模式下把服务端账单缓存到本地（离线可读）——
   *   **绝不能**被当成待合并数据，否则「把服务端已有的账单再创建一遍」，
   *   共享账本凭空翻倍且不可回滚。
   *
   * 不建索引，因此加这个字段**不需要 Dexie 版本升级**。
   */
  origin?: 'local' | 'cache';
  /**
   * 本地数据的「已处理」标记（**不建索引，因此不需要 Dexie 版本升级**）。
   *
   * 登录服务端后，本地账单可以被合并上去（见 `src/sync/merge.ts`）。
   * 合并过的行必须留痕，否则每次进计划列表都会再次提示、再次入队 ——
   * 同一笔账被推两遍。`skipped` 用于「用户明确表示不合并」。
   */
  merge_state?: 'merged' | 'skipped';
  /** 合并时间（ISO）。 */
  merged_at?: string;
  /** 合并到的服务端计划 id。 */
  merged_plan_id?: string;
}

/** 分享链接行。 */
export interface LocalShareRow {
  id: string;
  plan_id: string;
  /** 分享凭证（冗余一份，便于按 token 建索引查询）。 */
  token: string;
  link: ShareLink;
}

/** 本地数据库结构。 */
export class TripAtlasLocalDb extends Dexie {
  plans!: Table<LocalPlanRow, string>;
  members!: Table<LocalMemberRow, string>;
  expenses!: Table<LocalExpenseRow, string>;
  shares!: Table<LocalShareRow, string>;
  /** 离线同步队列（v2 新增）。 */
  outbox!: Table<OutboxRow, string>;

  constructor(name = 'tripatlas-client') {
    super(name);
    this.version(1).stores({
      plans: 'id, name, updated_at',
      members: 'id, plan_id',
      expenses: 'id, plan_id, occurred_on',
      shares: 'id, plan_id, token',
    });
    /**
     * v2：新增离线队列 `outbox`。
     *
     * 【为什么单独立一张表而不是塞进 expenses】队列条目要能跨重启存活、
     * 要能被单独计数（UI 的「待同步 N 条」）、还要带重试与冲突状态 ——
     * 这些字段与账单本身无关，混在一起会让账单表变成半队列半业务表。
     *
     * 【升级是安全的】Dexie 的版本升级在 IndexedDB 事务里完成，
     * 已有 plans/members/expenses/shares 数据原样保留（只加表、不改表）。
     */
    this.version(2).stores({
      outbox: 'client_mutation_id, state, plan_id, created_at',
    });
    /**
     * 【刻意不做 v3 迁移】
     *
     * v2 的 `outbox` 行没有 `owner_user_id`。曾考虑在升级时用「升级那一刻的
     * 登录用户」回填，但这条路有两个硬伤：
     *
     * 1. **无会话升级会造出永久孤儿**：回填成哨兵值后，`takeDue` 取不到、
     *    `countByState(当前用户)` 数不到、`retryAllFailed` 也碰不到 ——
     *    条目还在库里，但对用户完全不可见，且没有任何恢复入口。
     * 2. **回填本身就是一次串号**：A 记的账没同步就退出，B 登录时恰好升级，
     *    A 的行就被回填成 B，B 的令牌会把它们推上去 —— 这正是多账号隔离
     *    要防的事，却在迁移时点又做了一遍。
     *
     * 因此：**不猜归属**。遗留行的 `owner_user_id` 保持空，
     * 由 `outbox.countByState` 计入「可见」、由 `retryAllFailed` 在用户
     * **主动点重试**时认领给当前用户（明确交互，不是静默分配）。
     */
  }
}

/** 进程内单例。 */
export const localDb = new TripAtlasLocalDb();

/** 种子数据里用到的成员 id（顺序即余数分配顺序）。 */
const MEMBER_IDS = ['local-member-owner', 'local-member-a', 'local-member-b'] as const;

/** 演示行程的标题（与平台仓的 Web 端演示数据保持一致）。 */
export const SEED_TRIP_TITLE = seedProfile.title;

/** 演示计划的标题（与平台仓的 Web 端演示数据保持一致）。 */
export const SEED_PLAN_TITLE = seedProfile.planTitle;

/** 演示行程的年份。**
 *
 * 【必须显式指定】迁移器的 `year` 缺省值是**当前年份**（`new Date().getFullYear()`），
 * 而参考样例的日期只有「月/日」。若不钉死年份，迁移结果会随系统时间漂移，
 * 导致客户端与 Web 端的 TripData 不一致 → 跨仓视觉门禁误报。
 * 平台仓的 Web 端固定用 2027，这里必须一致。
 */
export const SEED_TRIP_YEAR = seedProfile.year;

/**
 * 由旧格式 fixture 迁移出种子行程。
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

/** 生成一条种子账单（份额快照用共享包的 `splitEqual`）。 */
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

/** 种子时间戳（固定值，保证本地模式多次启动结果一致）。 */
const SEED_TIME = '2026-12-01T00:00:00.000Z';

/**
 * 写入种子数据（幂等：已有数据时直接返回）。
 *
 * @param db 本地数据库实例
 */
export async function ensureSeeded(db: TripAtlasLocalDb = localDb): Promise<void> {
  const existing = await db.plans.get(LOCAL_PLAN_ID);
  if (existing) return;

  const trip = buildSeedTrip();
  const travelers = trip.meta.travelers;

  const members: Member[] = [
    {
      id: MEMBER_IDS[0],
      user_id: 'local-user-owner',
      plan_id: LOCAL_PLAN_ID,
      display_name: '张三（我）',
      role: 'owner',
      contact: 'none',
      joined_at: SEED_TIME,
      status: 'active',
    },
    {
      id: MEMBER_IDS[1],
      user_id: 'local-user-a',
      plan_id: LOCAL_PLAN_ID,
      display_name: '李四',
      role: 'admin',
      contact: 'none',
      joined_at: SEED_TIME,
      status: 'active',
    },
    {
      id: MEMBER_IDS[2],
      user_id: 'local-user-b',
      plan_id: LOCAL_PLAN_ID,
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
    token: LOCAL_SHARE_TOKEN,
    plan_id: LOCAL_PLAN_ID,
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
        id: LOCAL_PLAN_ID,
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
        await db.members.put({ id: member.id, plan_id: LOCAL_PLAN_ID, member });
      }
      for (const expense of expenses) {
        await db.expenses.put({ id: expense.id, plan_id: LOCAL_PLAN_ID, expense });
      }
      await db.shares.put({
        id: shareLink.id,
        plan_id: LOCAL_PLAN_ID,
        token: shareLink.token,
        link: shareLink,
      });
    },
  );
}
