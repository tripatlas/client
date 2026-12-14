/**
 * 离线队列（outbox）—— **持久化的待推送变更表**。
 * ---------------------------------------------------------------
 * 【为什么要有 outbox】产品要求「新增/编辑账单」在离线时**本地入队、联网后同步**。
 * 内存队列在 App 被系统杀掉后会丢，所以队列必须落在 IndexedDB（Dexie `outbox` 表）。
 *
 * 【三条硬约束】
 * 1. **幂等**：每条的 `client_mutation_id` 在入队时生成一次，之后永不改变 ——
 *    重试、重启、重复推送都靠它让服务端识别「这条我处理过了」（返回 `already_applied`）。
 * 2. **顺序**：同一条目的重试不能插队到更新之前，因此取出时按 `created_at` 升序；
 *    同一计划的变更天然保持 FIFO。
 * 3. **不静默丢弃**：服务端返回 `conflict` / `failed` 时条目**留在表里**，
 *    只在 `state` 上标记 —— 丢了就再也对不上账。
 *
 * 【边界】本文件只做「队列的存取与状态迁移」，不发起任何网络请求（那是 engine 的事）。
 */
import type { TripAtlasLocalDb } from '../db/local';
import {
  BACKOFF_BASE_MS,
  BACKOFF_MAX_MS,
  MAX_ATTEMPTS,
  type OutboxRow,
  type OutboxState,
  type SyncEntity,
  type SyncMutation,
  type SyncOp,
} from './types';

/** 入队入参。 */
export interface EnqueueInput {
  /**
   * 归属用户 id（入队时的登录用户）。
   *
   * 必填且**不可后补**：队列是设备级的，账号可以换；
   * 缺了它就无法判断某条待推送变更到底属于谁。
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
  /** 指定幂等键（缺省自动生成；测试用）。 */
  client_mutation_id?: string;
}

/**
 * 生成幂等键。
 *
 * 优先用 `crypto.randomUUID()`；老 WebView 无此 API 时退化为「时间戳 + 随机数」，
 * **仍然满足唯一性要求**（服务端只要求字符串，不校验格式）。
 *
 * @returns 幂等键
 */
export function newMutationId(): string {
  const globalCrypto = (globalThis as { crypto?: Crypto }).crypto;
  if (globalCrypto && typeof globalCrypto.randomUUID === 'function') {
    return globalCrypto.randomUUID();
  }
  const random = Math.random().toString(16).slice(2, 10);
  return `m-${Date.now().toString(16)}-${random}`;
}

/**
 * 计算第 `attempts` 次失败后的退避时长（毫秒）。
 *
 * 指数退避 + 抖动：`base * 2^(attempts-1)`，封顶 {@link BACKOFF_MAX_MS}。
 * 抖动只取 0–25%，避免多台设备同时重试造成尖峰。
 *
 * @param attempts 已失败次数（从 1 开始）
 * @param random 随机源（测试注入）
 * @returns 退避毫秒数
 */
export function backoffMs(attempts: number, random: () => number = Math.random): number {
  const exponent = Math.max(0, attempts - 1);
  const raw = Math.min(BACKOFF_BASE_MS * 2 ** exponent, BACKOFF_MAX_MS);
  const jitter = raw * 0.25 * random();
  return Math.round(raw + jitter);
}

/**
 * 入队一条变更。
 *
 * @param db 本地库
 * @param input 入参
 * @param now 当前时间（测试注入）
 * @returns 已写入的队列行
 */
export async function enqueue(
  db: TripAtlasLocalDb,
  input: EnqueueInput,
  now: () => Date = () => new Date(),
): Promise<OutboxRow> {
  const timestamp = now().toISOString();
  const row: OutboxRow = {
    client_mutation_id: input.client_mutation_id ?? newMutationId(),
    owner_user_id: input.owner_user_id,
    entity: input.entity,
    op: input.op,
    plan_id: input.plan_id,
    payload: input.payload,
    ...(input.base_rev !== undefined ? { base_rev: input.base_rev } : {}),
    created_at: timestamp,
    state: 'pending',
    attempts: 0,
    next_attempt_at: timestamp,
  };
  await db.outbox.put(row);
  return row;
}

/**
 * 取出可以尝试推送的条目（按 FIFO）。
 *
 * @param db 本地库
 * @param limit 最多取多少条
 * @param now 当前时间（用于判断 `next_attempt_at` 是否已到）
 * @returns 待推送条目
 */
export async function takeDue(
  db: TripAtlasLocalDb,
  limit: number,
  ownerUserId: string,
  now: () => Date = () => new Date(),
): Promise<OutboxRow[]> {
  const nowIso = now().toISOString();
  const pending = await db.outbox.where('state').equals('pending').toArray();

  // 只取**当前登录用户**的条目：别的账号残留的变更必须挂起等本人登录。
  // 无归属的遗留条目**也不取** —— 自动推等于替用户猜归属，共享设备上就是串号。
  const owned = pending.filter((row) => row.owner_user_id === ownerUserId);
  const due = owned
    .filter((row) => row.next_attempt_at <= nowIso)
    .sort((a, b) =>
      a.created_at === b.created_at
        ? a.client_mutation_id.localeCompare(b.client_mutation_id)
        : a.created_at.localeCompare(b.created_at),
    );

  // 同一计划的变更必须**保序**：若某条较早的变更还在退避期，后续变更不得插队。
  // 否则会出现「update 先于 create 推上去」→ 服务端找不到该单 → 失败。
  const blockedPlans = new Set<string>();
  for (const row of owned) {
    if (row.next_attempt_at > nowIso) blockedPlans.add(row.plan_id);
  }
  return due.filter((row) => !blockedPlans.has(row.plan_id)).slice(0, limit);
}

/**
 * 队列状态计数。
 *
 * @param db 本地库
 * @returns 各状态条目数
 */
export async function countByState(
  db: TripAtlasLocalDb,
  ownerUserId?: string,
): Promise<Record<OutboxState, number>> {
  const rows = await db.outbox.toArray();
  const counts: Record<OutboxState, number> = { pending: 0, conflict: 0, failed: 0 };
  for (const row of rows) {
    // 无归属的遗留条目（升级前入队）也计入 —— 否则它们在 UI 上彻底消失，
    // 用户永远不知道有几笔账没同步出去。它们不会被自动推送（见 takeDue），
    // 只能由用户主动点重试来认领。
    if (ownerUserId !== undefined && row.owner_user_id && row.owner_user_id !== ownerUserId) continue;
    counts[row.state] += 1;
  }
  return counts;
}

/**
 * 读取全部条目（UI 冲突面板用）。
 *
 * @param db 本地库
 * @param state 过滤状态（缺省全部）
 * @returns 条目列表（FIFO）
 */
export async function listRows(
  db: TripAtlasLocalDb,
  state?: OutboxState,
  ownerUserId?: string,
): Promise<OutboxRow[]> {
  const rows = state
    ? await db.outbox.where('state').equals(state).toArray()
    : await db.outbox.toArray();
  return rows
    .filter((row) => ownerUserId === undefined || row.owner_user_id === ownerUserId)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/**
 * 出队（推送成功后删除）。
 *
 * @param db 本地库
 * @param ids 幂等键列表
 */
export async function remove(db: TripAtlasLocalDb, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.outbox.bulkDelete([...ids]);
}

/**
 * 标记为冲突（**保留**条目，等服务端值落地后由人决定如何处理）。
 *
 * @param db 本地库
 * @param id 幂等键
 * @param serverValue 服务端当前值
 * @param message 冲突说明
 */
export async function markConflict(
  db: TripAtlasLocalDb,
  id: string,
  serverValue: unknown,
  message: string,
): Promise<void> {
  await db.outbox.update(id, { state: 'conflict', last_error: message, server_value: serverValue });
}

/**
 * 记录一次失败并安排退避重试；超过 {@link MAX_ATTEMPTS} 次转 `failed`。
 *
 * @param db 本地库
 * @param id 幂等键
 * @param message 失败原因
 * @param now 当前时间
 * @param random 随机源（测试注入）
 * @returns 更新后的条目（不存在时返回 undefined）
 */
export async function markAttemptFailed(
  db: TripAtlasLocalDb,
  id: string,
  message: string,
  now: () => Date = () => new Date(),
  random: () => number = Math.random,
): Promise<OutboxRow | undefined> {
  const row = await db.outbox.get(id);
  if (!row) return undefined;
  const attempts = row.attempts + 1;
  const exhausted = attempts >= MAX_ATTEMPTS;
  const nextAt = new Date(now().getTime() + backoffMs(attempts, random)).toISOString();
  const next: OutboxRow = {
    ...row,
    attempts,
    state: exhausted ? 'failed' : 'pending',
    next_attempt_at: exhausted ? row.next_attempt_at : nextAt,
    last_error: message,
  };
  await db.outbox.put(next);
  return next;
}

/**
 * 手动重试：把所有 `failed` / `conflict` 条目重置为可立即推送的 `pending`。
 *
 * @param db 本地库
 * @param now 当前时间
 * @returns 被重置的条目数
 */
export async function retryAllFailed(
  db: TripAtlasLocalDb,
  ownerUserId: string,
  now: () => Date = () => new Date(),
): Promise<number> {
  const nowIso = now().toISOString();
  const rows = await db.outbox.toArray();
  // 只重置**当前用户**的 `failed`。
  //
  // 刻意**不碰 `conflict`**：冲突条目带着旧的 `base_rev`，直接重置为 pending
  // 只会用同一个 base_rev 再推一次、再冲突一次 —— 变成「点重试永远转圈」。
  // 冲突必须由人显式决策（以服务端为准 / 以本地为准），这是独立的交互，
  // 当前客户端只产生 create 变更，update/delete 分支不可达，故该路径尚未接线。
  const targets = rows.filter(
    (row) => row.state === 'failed' && (!row.owner_user_id || row.owner_user_id === ownerUserId),
  );
  for (const row of targets) {
    // 无归属的遗留条目在这里**认领**给当前用户：用户主动点了重试，
    // 等于确认「这些是我的」。迁移时不猜归属，就是为了把这一步留给明确交互。
    await db.outbox.put({
      ...row,
      owner_user_id: ownerUserId,
      state: 'pending',
      attempts: 0,
      next_attempt_at: nowIso,
    });
  }
  return targets.length;
}

/**
 * 队列行 → 推送请求体元素。
 *
 * @param row 队列行
 * @returns push 用的 mutation
 */
export function toMutation(row: OutboxRow): SyncMutation {
  return {
    client_mutation_id: row.client_mutation_id,
    entity: row.entity,
    op: row.op,
    payload: row.payload,
    plan_id: row.plan_id,
    ...(row.base_rev !== undefined ? { base_rev: row.base_rev } : {}),
  };
}
