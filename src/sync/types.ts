/**
 * 离线同步队列的**契约层**（类型 + 常量）。
 * ---------------------------------------------------------------
 * 与服务端 `apps/server/src/modules/sync/routes.ts`（Y01/Y02）逐字段对齐：
 *
 * | 服务端 | 本文件 |
 * |---|---|
 * | `POST /api/sync/push` 的 body | {@link SyncPushRequest} |
 * | push 的响应 | {@link SyncPushResponse} |
 * | `GET /api/sync/pull` 的响应 | {@link SyncPullResponse} |
 *
 * 【边界】本文件**只有类型与常量**，不含任何算法 ——
 * 队列行为在 `outbox.ts`，编排在 `engine.ts`。
 */

/** 同步实体类型（与服务端 `entity` 枚举一致）。 */
export type SyncEntity = 'plan' | 'expense';

/** 同步操作类型（与服务端 `op` 枚举一致）。 */
export type SyncOp = 'create' | 'update' | 'delete';

/** 单条待推送变更（push 的请求体元素）。 */
export interface SyncMutation {
  /** 幂等键（UUID v4）；同一键重复推送，服务端返回 `already_applied`。 */
  client_mutation_id: string;
  /** 实体类型。 */
  entity: SyncEntity;
  /** 操作类型。 */
  op: SyncOp;
  /** 变更内容。 */
  payload: Record<string, unknown>;
  /** 客户端看到的版本号；与服务器不一致时服务端返回 `conflict`（不静默覆盖）。 */
  base_rev?: number;
  /** 所属计划；账单类变更必填（服务端用它做成员鉴权）。 */
  plan_id?: string;
}

/** 单条变更的处理结果。 */
export interface SyncMutationResult {
  /** 对应的幂等键。 */
  client_mutation_id: string;
  /**
   * 处理状态：
   * - `applied`：本次已生效；
   * - `already_applied`：此前已生效（幂等命中）；
   * - `conflict`：`base_rev` 与服务端不一致，**未写入**，`server_value` 带服务端当前值；
   * - `failed`：业务失败（无权限 / 参数非法等），`message` 给原因；
   * - `unsupported`：服务端不支持的实体类型。
   */
  status: 'applied' | 'already_applied' | 'conflict' | 'failed' | 'unsupported';
  /** 生效后的服务端版本号。 */
  rev?: number;
  /** 失败原因。 */
  message?: string;
  /** 冲突时服务端当前值。 */
  server_value?: unknown;
}

/** push 响应。 */
export interface SyncPushResponse {
  /** 每条 mutation 的结果（顺序与请求一致）。 */
  results: SyncMutationResult[];
  /** 服务端游标（下次 pull 的 `since`）。 */
  server_cursor: string;
}

/** 服务端变更条目（pull 返回）。 */
export interface SyncChange {
  /** 实体类型。 */
  entity: SyncEntity;
  /** 实体 id。 */
  id: string;
  /** `upsert` = 新增或更新；`delete` = 已删除。 */
  op: 'upsert' | 'delete';
  /** 服务端版本号。 */
  rev: number;
  /** 服务端更新时间（ISO）。 */
  updated_at: string;
  /** 实体内容。 */
  payload: Record<string, unknown>;
}

/** pull 响应。 */
export interface SyncPullResponse {
  /** 变更列表（按 `updated_at` 升序）。 */
  changes: SyncChange[];
  /** 下次 pull 的游标。 */
  server_cursor: string;
}

/**
 * 队列条目的生命周期状态。
 *
 * ```
 *            enqueue
 *               │
 *               ▼
 *  ┌──────── pending ────────┐
 *  │      │            │     │
 *  │  applied      conflict  │
 *  │      │            │     │
 *  │      ▼            ▼     │
 *  │   （删除）    conflict ──┘ 手动重试 / 重新入队
 *  │                 │
 *  │            failed（超过最大重试次数）
 *  └─────────────────┘
 * ```
 */
export type OutboxState = 'pending' | 'conflict' | 'failed';

/** 队列行（Dexie `outbox` 表）。 */
export interface OutboxRow {
  /** 主键 = 幂等键。 */
  client_mutation_id: string;
  /**
   * 归属用户 id（**入队时的登录用户**）。
   *
   * 【为什么必须有这一列】队列是**设备级**存储，而账号可以在同一台设备上换。
   * 若不带归属，A 退出、B 登录后，引擎会拿 **B 的令牌**把 A 的待推送条目推上去；
   * 服务端只校验「B 是不是该计划成员」，于是 A 的账会以 B 的名义落库 ——
   * 记账人归属永久记错，且 A 的金额/备注被 B 看到。
   * 有了这一列，引擎只推「属于当前登录用户」的条目，其余挂起等本人登录。
   */
  owner_user_id: string;
  /** 实体类型。 */
  entity: SyncEntity;
  /** 操作类型。 */
  op: SyncOp;
  /** 所属计划（账单必填）。 */
  plan_id: string;
  /** 变更内容。 */
  payload: Record<string, unknown>;
  /** 客户端基准版本。 */
  base_rev?: number;
  /** 入队时间（ISO），用于 FIFO 排序。 */
  created_at: string;
  /** 生命周期状态。 */
  state: OutboxState;
  /** 已尝试推送次数（0 = 从未尝试）。 */
  attempts: number;
  /** 下次可尝试时间（ISO）；未到时间的条目不会被 flush 取出。 */
  next_attempt_at: string;
  /** 最近一次失败原因。 */
  last_error?: string;
  /** 冲突时服务端当前值（供 UI 展示「以谁为准」）。 */
  server_value?: unknown;
}

/** 单次 flush 的汇总（用于 UI 与日志）。 */
export interface FlushSummary {
  /** 本次取出的条目数。 */
  attempted: number;
  /** 成功（`applied` + `already_applied`）并已出队的条目数。 */
  applied: number;
  /** 判定为冲突的条目数。 */
  conflicts: number;
  /** 业务失败、已安排重试的条目数。 */
  failed: number;
  /** 是否因为网络/鉴权问题整体中止（此时条目全部保留并退避）。 */
  aborted: boolean;
  /** 中止原因。 */
  abort_reason?: string;
}

/** 队列快照（UI 直接消费）。 */
export interface SyncStatus {
  /** 待同步条目数（`state = pending`）。 */
  pending: number;
  /** 冲突条目数（需要人决策）。 */
  conflicts: number;
  /** 已放弃自动重试的条目数（超过最大重试次数）。 */
  failed: number;
  /** 是否正在推送。 */
  syncing: boolean;
  /** 最近一次错误信息（无错误为 null）。 */
  last_error: string | null;
  /** 最近一次成功同步时间（ISO；从未成功为 null）。 */
  last_synced_at: string | null;
  /** pull 游标（ISO；null = 从未拉取过）。 */
  cursor: string | null;
}

/** 单次 flush 最多推送的条目数（服务端单次上限 500，这里取更保守的值）。 */
export const MAX_BATCH_SIZE = 50;

/** 单条变更最多自动重试次数；超过后转 `failed`，等人工介入。 */
export const MAX_ATTEMPTS = 8;

/** 指数退避基数（毫秒）。 */
export const BACKOFF_BASE_MS = 2_000;

/** 指数退避上限（毫秒）。 */
export const BACKOFF_MAX_MS = 5 * 60_000;

/** 空状态（首次渲染用）。 */
export const EMPTY_SYNC_STATUS: SyncStatus = {
  pending: 0,
  conflicts: 0,
  failed: 0,
  syncing: false,
  last_error: null,
  last_synced_at: null,
  cursor: null,
};
