/**
 * 同步引擎（SyncEngine）—— 把 outbox 里的变更推上去、把服务端变更拉下来。
 * ---------------------------------------------------------------
 * 对齐服务端契约（平台仓 `modules/sync/routes.ts`）：
 *
 * | 动作 | 服务端接口 | 幂等 | 冲突语义 |
 * |---|---|---|---|
 * | 推送 | `POST /api/sync/push`（Y01） | 靠 `client_mutation_id` | `base_rev` 不匹配 → `conflict`，**不覆盖** |
 * | 拉取 | `GET /api/sync/pull`（Y02） | 天然幂等（游标） | — |
 *
 * 【设计取舍：为什么不是「后台常驻同步」】
 * Capacitor WebView 里没有可靠的后台执行环境（App 被切后台会被系统冻结），
 * 因此同步只在**前台**触发：① 启动时；② `online` 事件；③ 定时器（30s）；
 * ④ 手动点「重试」。这也与「同步队列可视化 + 手动重试入口」的产品要求一致 ——
 * 用户看得见、点得动，比一个假装在跑的后台服务更诚实。
 *
 * 【为什么 flush 失败不抛异常】
 * 调用方是「启动钩子 / 定时器 / 点击」，抛出去没人接。失败一律收敛成
 * {@link FlushSummary} + 状态广播，由 UI 展示。
 */
import type { TripAtlasLocalDb } from '../db/local';
import { getConnectionScope } from '../config/connection';
import { storage } from '../platform/storage';
import {
  countByState,
  markAttemptFailed,
  markConflict,
  remove,
  retryAllFailed,
  takeDue,
  toMutation,
} from './outbox';
import {
  EMPTY_SYNC_STATUS,
  MAX_BATCH_SIZE,
  type FlushSummary,
  type SyncMutation,
  type SyncPullResponse,
  type SyncPushResponse,
  type SyncStatus,
} from './types';

/**
 * pull 游标的持久化键**前缀**。
 *
 * 实际键是 `tripatlas.sync.cursor:<scope>:<userId>` —— 游标有两重归属：
 * 1. **账号**：「我拉到哪了」天然属于某个账号。共用一个键会让 B 登录后
 *    继承 A 的游标，从而**静默漏拉** A 之后、B 之前发生的全部变更。
 * 2. **服务端**：同一台设备先后连两个服务端时，两个库的游标互不可比，
 *    共用键会让第二个服务端的历史变更被跳过。
 */
export const SYNC_CURSOR_KEY = 'tripatlas.sync.cursor';

/**
 * 拼接某用户在某服务端上的游标键。
 *
 * @param ownerUserId 用户 id
 * @param scope 服务端作用域（缺省取当前连接）
 * @returns localStorage 键
 */
export function cursorKeyFor(ownerUserId: string, scope: string = getConnectionScope()): string {
  return `${SYNC_CURSOR_KEY}:${scope}:${ownerUserId}`;
}

/** 最近一次成功同步时间的持久化键（**前缀**）。 */
export const SYNC_LAST_AT_KEY = 'tripatlas.sync.last_at';

/**
 * 拼接最近一次成功同步时间的键。
 *
 * @param scope 服务端作用域（缺省取当前连接）
 * @returns localStorage 键
 */
export function lastSyncedAtKeyFor(scope: string = getConnectionScope()): string {
  return `${SYNC_LAST_AT_KEY}:${scope}`;
}

/**
 * 传输层（把网络细节挡在引擎之外，便于测试注入）。
 */
export interface SyncTransport {
  /**
   * 推送变更。
   *
   * @param mutations 变更列表
   * @returns 服务端结果
   */
  pushSync(mutations: readonly SyncMutation[]): Promise<SyncPushResponse>;
  /**
   * 拉取变更。
   *
   * @param since 游标（ISO；空串 = 从头拉）
   * @param planId 限定计划（可空）
   * @returns 服务端变更
   */
  pullSync(since: string, planId?: string): Promise<SyncPullResponse>;
}

/** 引擎依赖。 */
export interface SyncEngineDeps {
  /** 本地库（队列存放处）。 */
  db: TripAtlasLocalDb;
  /** 传输层。 */
  transport: SyncTransport;
  /**
   * 取当前登录用户 id；未登录返回 null。
   *
   * 未登录时引擎**不发任何请求**：没有身份就没有归属，推上去只会记错账。
   */
  getOwnerUserId: () => string | null;
  /** 时钟（测试注入）。 */
  now?: () => Date;
  /** 随机源（退避抖动，测试注入）。 */
  random?: () => number;
  /** 单批上限。 */
  batchSize?: number;
}

/** 状态监听器。 */
export type SyncStatusListener = (status: SyncStatus) => void;

/**
 * 同步引擎。
 *
 * 一个进程内**只应有一个实例**（见 `getSyncEngine()`）；但类本身无单例假设，
 * 便于测试里多实例并存。
 */
export class SyncEngine {
  private readonly db: TripAtlasLocalDb;
  private readonly transport: SyncTransport;
  private readonly getOwnerUserId: () => string | null;
  private readonly now: () => Date;
  private readonly random: () => number;
  private readonly batchSize: number;
  private readonly listeners = new Set<SyncStatusListener>();
  private syncing = false;
  private lastError: string | null = null;
  /** 同一个引擎内串行化 flush，避免两次 flush 取到同一批条目。 */
  private inflight: Promise<FlushSummary> | null = null;

  constructor(deps: SyncEngineDeps) {
    this.db = deps.db;
    this.transport = deps.transport;
    this.getOwnerUserId = deps.getOwnerUserId;
    this.now = deps.now ?? (() => new Date());
    this.random = deps.random ?? Math.random;
    this.batchSize = deps.batchSize ?? MAX_BATCH_SIZE;
  }

  /**
   * 订阅状态变化。
   *
   * @param listener 监听器
   * @returns 取消订阅函数
   */
  subscribe(listener: SyncStatusListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * 读取当前状态（含队列计数）。
   *
   * @returns 状态快照
   */
  async getStatus(): Promise<SyncStatus> {
    const owner = this.getOwnerUserId();
    const counts = await countByState(this.db, owner ?? undefined);
    return {
      ...EMPTY_SYNC_STATUS,
      pending: counts.pending,
      conflicts: counts.conflict,
      failed: counts.failed,
      syncing: this.syncing,
      last_error: this.lastError,
      last_synced_at: owner ? storage.getItem(lastSyncedAtKeyFor()) : null,
      cursor: owner ? storage.getItem(cursorKeyFor(owner)) : null,
    };
  }

  /**
   * 推送一批待同步变更（串行化：并发调用复用同一个 Promise）。
   *
   * @returns 本次汇总
   */
  async flush(): Promise<FlushSummary> {
    if (this.inflight) return this.inflight;
    this.inflight = this.runFlush().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  /**
   * 拉取服务端变更（更新游标）。
   *
   * @param planId 限定计划（可空）
   * @returns 变更列表；网络失败时返回空数组并把错误记进状态
   */
  async pull(planId?: string): Promise<SyncPullResponse['changes']> {
    const owner = this.getOwnerUserId();
    if (!owner) return [];
    const since = storage.getItem(cursorKeyFor(owner)) ?? '';
    try {
      const response = await this.transport.pullSync(since, planId);
      storage.setItem(cursorKeyFor(owner), response.server_cursor);
      storage.setItem(lastSyncedAtKeyFor(), this.now().toISOString());
      this.lastError = null;
      await this.emit();
      return response.changes;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      await this.emit();
      return [];
    }
  }

  /**
   * 手动重试：把所有 `failed` / `conflict` 重置为待推送，然后立刻 flush。
   *
   * @returns 本次汇总
   */
  async retryAll(): Promise<FlushSummary> {
    const owner = this.getOwnerUserId();
    if (!owner) return { attempted: 0, applied: 0, conflicts: 0, failed: 0, aborted: false };
    await retryAllFailed(this.db, owner, this.now);
    return this.flush();
  }

  /** 实际执行推送。 */
  private async runFlush(): Promise<FlushSummary> {
    const summary: FlushSummary = {
      attempted: 0,
      applied: 0,
      conflicts: 0,
      failed: 0,
      aborted: false,
    };

    const owner = this.getOwnerUserId();
    if (!owner) {
      // 未登录：不推。条目原样留在队列里，等本人登录再同步。
      await this.emit();
      return summary;
    }

    const batch = await takeDue(this.db, this.batchSize, owner, this.now);
    if (batch.length === 0) {
      await this.emit();
      return summary;
    }

    this.syncing = true;
    await this.emit();

    try {
      summary.attempted = batch.length;
      const response = await this.transport.pushSync(batch.map(toMutation));
      const byId = new Map(response.results.map((result) => [result.client_mutation_id, result]));

      const appliedIds: string[] = [];
      for (const row of batch) {
        const result = byId.get(row.client_mutation_id);
        if (!result) {
          // 服务端没回这条的结果 —— 视为失败，保留并退避，**绝不丢弃**
          summary.failed += 1;
          await markAttemptFailed(this.db, row.client_mutation_id, '服务端未返回该条结果', this.now, this.random);
          continue;
        }
        if (result.status === 'applied' || result.status === 'already_applied') {
          appliedIds.push(row.client_mutation_id);
          summary.applied += 1;
          continue;
        }
        if (result.status === 'conflict') {
          summary.conflicts += 1;
          await markConflict(
            this.db,
            row.client_mutation_id,
            result.server_value,
            result.message ?? '服务端版本已变化',
          );
          continue;
        }
        // failed / unsupported
        summary.failed += 1;
        await markAttemptFailed(
          this.db,
          row.client_mutation_id,
          result.message ?? `服务端返回 ${result.status}`,
          this.now,
          this.random,
        );
      }

      await remove(this.db, appliedIds);
      // ⚠️ **不写 pull 游标**。push 返回的 `server_cursor` 与「我拉到哪了」无关；
      // 早先这里把 push 的游标写进 pull 游标键，于是每次本地记账都会把游标推到
      // 「现在」—— 这期间**别人**产生的变更会被永久跳过（共享计划下必现）。
      // pull 游标只由 `pull()` 写。
      if (summary.applied > 0) storage.setItem(lastSyncedAtKeyFor(), this.now().toISOString());
      this.lastError = summary.failed > 0 || summary.conflicts > 0 ? '部分变更未同步成功，请查看队列' : null;
    } catch (error) {
      // 网络 / 鉴权层失败：整批保留并统一退避
      const message = error instanceof Error ? error.message : String(error);
      summary.aborted = true;
      summary.abort_reason = message;
      this.lastError = message;
      for (const row of batch) {
        await markAttemptFailed(this.db, row.client_mutation_id, message, this.now, this.random);
      }
    } finally {
      this.syncing = false;
      await this.emit();
    }

    return summary;
  }

  /** 广播状态。 */
  private async emit(): Promise<void> {
    if (this.listeners.size === 0) return;
    const status = await this.getStatus();
    for (const listener of this.listeners) listener(status);
  }
}

/** 进程内单例。 */
let engine: SyncEngine | null = null;

/**
 * 获取同步引擎单例。
 *
 * @param factory 首次创建时的构造器（测试注入 transport）
 * @returns 引擎实例
 */
export function getSyncEngine(factory: () => SyncEngine): SyncEngine {
  if (!engine) engine = factory();
  return engine;
}

/** 重置单例（测试用）。 */
export function resetSyncEngine(): void {
  engine = null;
}
