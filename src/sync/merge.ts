/**
 * 本地数据合并（本地模式 → 服务端计划）。
 * ---------------------------------------------------------------
 * 【要解决的问题】用户在本地模式下记了账，
 * 之后才在登录页连上服务端。若不合并，这些账单就只留在设备里 ——
 * 换机 / 清缓存即永久丢失，且服务端的团队账目永远少这几笔。
 *
 * 【为什么不能「原样推上去」】本地账单引用的是**本地成员 id**
 * （`local-member-owner` 等），服务端会校验：
 * - `payer_id` 必须是该计划的活动成员，否则拒绝（防止幽灵付款人）；
 * - `participants` 会被过滤成该计划成员，全被过滤掉则直接报错。
 * 因此合并必须先做**成员映射**（本地成员 → 目标计划成员），
 * 映射不到的一律落到「当前登录用户的成员」上，而不是丢掉整笔账。
 *
 * 【为什么走 outbox 而不是直接调 REST】合并是**批量写入**，断网 / 中途失败
 * 都可能发生。走 outbox 有三个好处：① 每条都有幂等键，重试不会重复记账；
 * ② 失败条目留在队列里可见、可重试；③ 与「离线记账」共用同一条链路，
 * 不需要第二套错误处理。
 *
 * 【为什么合并后要打标记】不打标记就会每次进列表都提示、再次入队 ——
 * 同一笔账被推两遍。`merge_state` 只加字段、不建索引，因此**不需要 Dexie 升级**。
 */
import type { TripAtlasLocalDb } from '../db/local';
import { localDb } from '../db/local';
import { enqueue } from './outbox';

/** 一条待合并的本地账单（UI 直接消费）。 */
export interface MergeCandidate {
  /** 本地账单 id。 */
  id: string;
  /** 所属本地计划 id。 */
  plan_id: string;
  /** 发生日期（YYYY-MM-DD）。 */
  occurred_on: string;
  /** 费用类型。 */
  category: string;
  /** 金额（分）。 */
  amount: number;
  /** 付款成员 id（本地）。 */
  payer_id: string;
  /** 参与分摊的本地成员 id。 */
  participants: string[];
  /** 备注。 */
  note?: string;
}

/** 合并结果。 */
export interface MergeOutcome {
  /** 已入队（待推送）的条数。 */
  enqueued: number;
  /** 跳过（本地已不存在 / 已处理）的条数。 */
  skipped: number;
}

/**
 * 列出所有**尚未处理**的本地账单。
 *
 * @param db 本地库
 * @returns 待合并账单（按日期升序）
 */
export async function listMergeCandidates(db: TripAtlasLocalDb = localDb): Promise<MergeCandidate[]> {
  const rows = await db.expenses.toArray();
  return rows
    // 只认「本地自记」：`origin === 'cache'` 是服务端账单的离线副本，
    // 把它当候选会导致「服务端已有的账再创建一遍」→ 共享账本翻倍且不可回滚。
    .filter((row) => row.origin !== 'cache' && row.merge_state === undefined)
    .map((row) => ({
      id: row.id,
      plan_id: row.plan_id,
      occurred_on: row.expense.occurred_on,
      category: row.expense.category,
      amount: row.expense.amount,
      payer_id: row.expense.payer_id,
      participants: [...row.expense.participants],
      ...(row.expense.note ? { note: row.expense.note } : {}),
    }))
    .sort((a, b) =>
      a.occurred_on === b.occurred_on
        ? a.id.localeCompare(b.id)
        : a.occurred_on.localeCompare(b.occurred_on),
    );
}

/**
 * 统计待合并账单数（用于列表页提示）。
 *
 * @param db 本地库
 * @returns 条数
 */
export async function countMergeCandidates(db: TripAtlasLocalDb = localDb): Promise<number> {
  const rows = await db.expenses.toArray();
  return rows.filter((row) => row.origin !== 'cache' && row.merge_state === undefined).length;
}

/**
 * 列出本地成员（合并映射的左侧）。
 *
 * 【为什么跨计划聚合】本地可以有多个计划（用户自己建的），待合并账单可能来自
 * 其中任意一个；只取某一个固定计划会漏掉其它计划的成员，导致映射不全。
 * 同一成员 id 只保留一条。
 *
 * @param db 本地库
 * @returns 本地成员（含展示名）
 */
export async function listLocalMembers(
  db: TripAtlasLocalDb = localDb,
): Promise<Array<{ id: string; display_name: string }>> {
  const rows = await db.members.toArray();
  const seen = new Map<string, { id: string; display_name: string }>();
  for (const row of rows) {
    if (seen.has(row.member.id)) continue;
    seen.set(row.member.id, { id: row.member.id, display_name: row.member.display_name });
  }
  return [...seen.values()];
}

/**
 * 按展示名给出成员映射的初始建议。
 *
 * 只做**建议**，不代替用户决策：映射错了会把账记到别人头上，
 * 因此 UI 必须把结果摊开给用户确认 / 修改。
 *
 * @param localMembers 本地成员
 * @param remoteMembers 目标计划成员
 * @returns 本地成员 id → 目标成员 id（未命中则缺省）
 */
export function suggestMemberMapping(
  localMembers: ReadonlyArray<{ id: string; display_name: string }>,
  remoteMembers: ReadonlyArray<{ id: string; display_name: string }>,
): Record<string, string> {
  const byName = new Map<string, string>();
  for (const member of remoteMembers) byName.set(member.display_name.trim(), member.id);
  const mapping: Record<string, string> = {};
  for (const local of localMembers) {
    const hit = byName.get(local.display_name.trim());
    if (hit) mapping[local.id] = hit;
  }
  return mapping;
}

/** 合并入参。 */
export interface MergeOptions {
  /** 本地库。 */
  db?: TripAtlasLocalDb;
  /** 当前登录用户 id（队列归属，必填）。 */
  ownerUserId: string;
  /** 目标服务端计划 id。 */
  targetPlanId: string;
  /** 要合并的本地账单 id。 */
  expenseIds: readonly string[];
  /** 本地成员 id → 目标计划成员 id（缺省 / null = 未映射）。 */
  memberMap: Readonly<Record<string, string | null>>;
  /** 兜底成员（通常 = 当前用户在该计划的成员 id）。 */
  fallbackMemberId: string;
  /** 时钟（测试注入）。 */
  now?: () => Date;
}

/**
 * 把选中的本地账单合并到服务端计划（**入队**，不直接发请求）。
 *
 * 调用方在拿到结果后应触发一次 `engine.flush()`，把队列推上去。
 *
 * @param options 合并入参
 * @returns 合并结果
 */
export async function mergeLocalExpenses(options: MergeOptions): Promise<MergeOutcome> {
  const db = options.db ?? localDb;
  const now = options.now ?? (() => new Date());
  const outcome: MergeOutcome = { enqueued: 0, skipped: 0 };

  for (const id of options.expenseIds) {
    const row = await db.expenses.get(id);
    if (!row || row.merge_state !== undefined || row.origin === 'cache') {
      outcome.skipped += 1;
      continue;
    }

    /**
     * 取映射结果。
     *
     * 【为什么不能只写 `?? fallback`】下拉里的「（不映射）」写入的是**空串**，
     * 而 `??` 只拦 `null/undefined` —— 空串会一路进 payload 变成 `payer_id: ''`，
     * 服务端校验失败，可这一行已经被标记为 `merged`，卡片消失、只剩顶栏失败。
     */
    const mapped = (localId: string): string | null => {
      const value = options.memberMap[localId];
      return typeof value === 'string' && value !== '' ? value : null;
    };

    // 成员映射：去重且保序（顺序决定余数分配，不能打乱）
    const participants: string[] = [];
    for (const localId of row.expense.participants) {
      const target = mapped(localId);
      if (target && !participants.includes(target)) participants.push(target);
    }
    // 一个都映射不上时落到「我」：宁可把分摊算在我头上（用户看得见、可再编辑），
    // 也不要让整笔账因为「参与者全被服务端过滤」而失败。
    if (participants.length === 0) participants.push(options.fallbackMemberId);

    const payer = mapped(row.expense.payer_id) ?? options.fallbackMemberId;

    await enqueue(
      db,
      {
        owner_user_id: options.ownerUserId,
        entity: 'expense',
        op: 'create',
        plan_id: options.targetPlanId,
        payload: {
          plan_id: options.targetPlanId,
          occurred_on: row.expense.occurred_on,
          category: row.expense.category,
          payment_method: row.expense.payment_method,
          payer_id: payer,
          amount: row.expense.amount,
          unit_basis: row.expense.unit_basis,
          split_mode: 'equal',
          participants,
          ...(row.expense.note ? { note: row.expense.note } : {}),
        },
      },
      now,
    );

    await db.expenses.update(id, {
      merge_state: 'merged',
      merged_at: now().toISOString(),
      merged_plan_id: options.targetPlanId,
    });
    outcome.enqueued += 1;
  }

  return outcome;
}

/**
 * 把选中的本地账单标记为「不合并」。
 *
 * 语义是「我知道这些数据在，但不想带过去」—— 之后不再提示，
 * 数据仍留在设备上（本地模式切回去还能看到）。
 *
 * @param ids 本地账单 id
 * @param db 本地库
 * @returns 被标记的条数
 */
export async function skipLocalExpenses(
  ids: readonly string[],
  db: TripAtlasLocalDb = localDb,
): Promise<number> {
  let marked = 0;
  for (const id of ids) {
    const row = await db.expenses.get(id);
    if (!row || row.merge_state !== undefined) continue;
    await db.expenses.update(id, { merge_state: 'skipped' });
    marked += 1;
  }
  return marked;
}
