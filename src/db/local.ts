/**
 * 本地库（Dexie / IndexedDB）—— **本地模式的唯一存储**。
 * ---------------------------------------------------------------
 * 用途：未连接服务端（用户在登录页选择「跳过，本地使用」）、或后端未就绪时，
 * 客户端仍能完整运行（浏览行程 / 记账 / 团队 / 分享），数据落在设备本地。
 * 之后连接服务端登录时，本地账单可以被**合并**上去（见 `src/sync/merge.ts`）。
 *
 * 【边界】本文件**只做存储结构定义**：不含任何金额/分摊/结算算法，
 * 也**不含任何预置数据** —— 本地库从空开始，计划由用户自己新建。
 */
import Dexie, { type Table } from 'dexie';
import type { Expense, Member, ShareLink, TripData } from '@tripatlas/shared/types';

import type { OutboxRow } from '../sync/types';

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

