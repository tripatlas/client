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
  now: () => Date = () => new Date(),
): Promise<OutboxRow[]> {
  const nowIso = now().toISOString();
  const pending = await db.outbox.where('state').equals('pending').toArray();
  return pending
    .filter((row) => row.next_attempt_at <= nowIso)
    .sort((a, b) => (a.created_at === b.created_at ? a.client_mutation_id.localeCompare(b.client_mutation_id) : a.created_at.localeCompare(b.created_at)))
    .slice(0, limit);
}

/**
 * 队列状态计数。
 *
 * @param db 本地库
 * @returns 各状态条目数
 */
export async function countByState(db: TripAtlasLocalDb): Promise<Record<OutboxState, number>> {
  const rows = await db.outbox.toArray();
  const counts: Record<OutboxState, number> = { pending: 0, conflict: 0, failed: 0 };
  for (const row of rows) counts[row.state] += 1;
  return counts;
}

/**
 * 读取全部条目（UI 冲突面板用）。
 *
 * @param db 本地库
 * @param state 过滤状态（缺省全部）
 * @returns 条目列表（FIFO）
 */
export async function listRows(db: TripAtlasLocalDb, state?: OutboxState): Promise<OutboxRow[]> {
  const rows = state
    ? await db.outbox.where('state').equals(state).toArray()
    : await db.outbox.toArray();
  return rows.sort((a, b) => a.created_at.localeCompare(b.created_at));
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
  now: () => Date = () => new Date(),
): Promise<number> {
  const nowIso = now().toISOString();
  const rows = await db.outbox.toArray();
  const targets = rows.filter((row) => row.state === 'failed' || row.state === 'conflict');
  for (const row of targets) {
    await db.outbox.put({ ...row, state: 'pending', attempts: 0, next_attempt_at: nowIso });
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
