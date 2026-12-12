/**
 * 仓储层（Repository）—— 页面与后端之间的唯一抽象。
 * ---------------------------------------------------------------
 * 两种实现，接口完全一致：
 *
 * | 实现 | 触发条件 | 数据来源 |
 * |---|---|---|
 * | `RemoteRepository` | 已在登录页连接服务端（远端模式） | 平台仓的 HTTP API |
 * | `LocalRepository`  | 未连接服务端（本地模式）/ 用户选择跳过 | Dexie（IndexedDB），空库起步 |
 *
 * 【模式是运行时可变的】用户可以在登录页随时换服务端或退回本地模式，
 * 因此 `getRepository()` 会跟着**连接版本号**重建单例 —— 页面里每次
 * 调用它都能拿到与当前连接一致的实现。
 *
 * 【边界】仓储层只搬运数据；金额、分摊、结算、阶段、渲染**一律**来自
 * `@tripatlas/shared`，本地模式也不例外（账单份额用共享包的 `splitEqual` 生成）。
 */
import { CONTRACT_VERSION, RENDERER_VERSION } from '@tripatlas/shared/contract';
import type { Expense, Member, ShareLink, TripData } from '@tripatlas/shared/types';
import { parseImport } from '@tripatlas/shared/parser';
import { splitEqual } from '@tripatlas/shared/split';

import { mergeImportedTrip } from '../lib/importMerge';

import { ApiClient, ApiError } from '../api/client';
import type {
  CreatePlanInput,
  CreateShareLinkInput,
  ImportRequestInput,
  ImportResult,
  LoginResponse,
  PlanDetail,
  PlanSummary,
  PublicSharePayload,
  SessionUser,
} from '../api/types';
import {
  getConnectionRevision,
  getRuntimeMode,
  type RuntimeMode,
} from '../config/connection';
import { localDb, type TripAtlasLocalDb } from '../db/local';
import { getSessionToken, getSessionUserId } from '../state/sessionStore';
import { getAppSyncEngine } from '../sync/index';
import { enqueue } from '../sync/outbox';
import { expenseFromOutboxRow } from '../sync/overlay';

export type { CreatePlanInput };

/** 新建账单的入参（金额单位为**分**，且必须是安全整数 —— 超过即拒绝）。 */
export interface CreateExpenseInput {
  /** 发生日期（YYYY-MM-DD）。 */
  occurred_on: string;
  /** 费用类型。 */
  category: Expense['category'];
  /** 支付方式。 */
  payment_method: Expense['payment_method'];
  /** 付款成员 id。 */
  payer_id: string;
  /** 金额（分）。 */
  amount: number;
  /** 计价口径。 */
  unit_basis: Expense['unit_basis'];
  /** 参与分摊的成员 id（顺序即余数分配顺序）。 */
  participants: string[];
  /** 备注（≤ 200 字）。 */
  note?: string;
}

/** 仓储接口。 */
export interface TripRepository {
  /** 运行模式。 */
  readonly mode: RuntimeMode;
  /** 登录。 */
  login(email: string, password: string): Promise<LoginResponse>;
  /** 当前用户。 */
  getMe(): Promise<SessionUser>;
  /** 计划列表。 */
  listPlans(): Promise<PlanSummary[]>;
  /** 计划详情。 */
  getPlan(planId: string): Promise<PlanDetail>;
  /**
   * 新建计划。
   *
   * 本地模式：直接写 Dexie（同时建 owner 成员 + 空行程骨架）；
   * 远端模式：`POST /api/plans`，由服务端建计划与成员。
   */
  createPlan(input: CreatePlanInput): Promise<PlanSummary>;
  /**
   * 更新计划基础资料（名称 / 出发地 / 目的地 / 人数 / 日期）。
   *
   * **导入行程不会调用它** —— 基础资料只由用户在这里改。
   */
  updatePlan(planId: string, patch: CreatePlanInput): Promise<void>;
  /** 行程数据。 */
  getItinerary(planId: string): Promise<TripData>;
  /** 成员列表。 */
  listMembers(planId: string): Promise<Member[]>;
  /** 账单列表（远端模式下含「待同步」的本地新建）。 */
  listExpenses(planId: string): Promise<Expense[]>;
  /**
   * 新建账单。
   *
   * 远端模式：**先入队再推送** —— 断网时也能记，联网后自动补上。
   * 本地模式：直接写 Dexie。
   */
  createExpense(planId: string, input: CreateExpenseInput): Promise<Expense>;
  /** 创建分享链接。 */
  createShareLink(planId: string, input: CreateShareLinkInput): Promise<ShareLink>;
  /** 分享页数据。 */
  getPublicShare(token: string, password?: string): Promise<PublicSharePayload>;
  /** 导入新版本行程。 */
  importItinerary(planId: string, input: ImportRequestInput): Promise<ImportResult>;
}

/**
 * 校验账单入参（金额与人数护栏）。
 *
 * @param input 入参
 * @throws 金额非安全整数 / 参与者为空 / 备注超长时抛出
 */
function assertExpenseInput(input: CreateExpenseInput): void {
  if (!Number.isSafeInteger(input.amount)) {
    throw new Error('金额必须是安全整数（单位：分）');
  }
  if (input.amount === 0) {
    throw new Error('金额不能为 0');
  }
  if (input.participants.length === 0) {
    throw new Error('至少选择一名分摊成员');
  }
  if (input.note !== undefined && input.note.length > 200) {
    throw new Error('备注不能超过 200 字');
  }
}

/**
 * 由入参构造一条完整的 Expense（含份额快照）。
 *
 * @param id 账单 id
 * @param input 入参
 * @returns 账单
 */
function buildExpense(id: string, input: CreateExpenseInput): Expense {
  const shares: Record<string, number> = {};
  for (const share of splitEqual(input.amount, input.participants, input.participants)) {
    shares[share.member_id] = share.amount;
  }
  return {
    id,
    occurred_on: input.occurred_on,
    phase_auto: true,
    category: input.category,
    payment_method: input.payment_method,
    payer_id: input.payer_id,
    amount: input.amount,
    currency: 'CNY',
    unit_basis: input.unit_basis,
    split_mode: 'equal',
    participants: [...input.participants],
    shares,
    ...(input.note ? { note: input.note } : {}),
  };
}

/* ── 远端实现 ───────────────────────────────────────────── */

/** 走 HTTP API 的仓储。 */
export class RemoteRepository implements TripRepository {
  readonly mode: RuntimeMode = 'remote';

  private readonly client: ApiClient;

  /** 本地缓存与离线队列所在的库（测试注入，缺省用全局单例）。 */
  private readonly db: TripAtlasLocalDb;

  constructor(client: ApiClient, db: TripAtlasLocalDb = localDb) {
    this.client = client;
    this.db = db;
  }

  login(email: string, password: string): Promise<LoginResponse> {
    return this.client.login(email, password);
  }

  getMe(): Promise<SessionUser> {
    return this.client.getMe();
  }

  listPlans(): Promise<PlanSummary[]> {
    return this.client.listPlans();
  }

  getPlan(planId: string): Promise<PlanDetail> {
    return this.client.getPlan(planId);
  }

  createPlan(input: CreatePlanInput): Promise<PlanSummary> {
    return this.client.createPlan(input);
  }

  async updatePlan(planId: string, patch: CreatePlanInput): Promise<void> {
    await this.client.updatePlan(planId, patch);
  }

  getItinerary(planId: string): Promise<TripData> {
    return this.client.getItinerary(planId);
  }

  listMembers(planId: string): Promise<Member[]> {
    return this.client.listMembers(planId);
  }

  listExpenses(planId: string): Promise<Expense[]> {
    return this.listExpensesWithOverlay(planId);
  }

  /**
   * 账单列表 = 服务端账单 + 队列里待推送的新建。
   *
   * 服务端不可达（断网）时退回**本地缓存**，保证「离线也能看已缓存账单」。
   *
   * @param planId 计划 id
   * @returns 账单列表
   */
  private async listExpensesWithOverlay(planId: string): Promise<Expense[]> {
    const overlay = await this.pendingExpenses(planId);
    try {
      const remote = await this.client.listExpenses(planId);
      await this.cacheExpenses(planId, remote);
      return [...remote, ...overlay];
    } catch (error) {
      if (error instanceof ApiError && error.isNetworkError) {
        const cached = await this.cachedExpenses(planId);
        return [...cached, ...overlay];
      }
      throw error;
    }
  }

  /**
   * 把服务端账单写入本地缓存（离线可读）。
   *
   * 先按计划清空再整批写入：服务端是**已落地账单的唯一真源**，
   * 增量合并会让「别人删掉的账单」永远留在本地。
   *
   * @param planId 计划 id
   * @param expenses 服务端账单
   */
  private async cacheExpenses(planId: string, expenses: readonly Expense[]): Promise<void> {
    // 服务端返回空数组时**不清缓存**：空数组既可能是「真的都删了」，
    // 也可能是「查询条件没命中 / 服务端刚重置」，无法区分。
    // 清掉的代价是用户断网后看不到任何历史账单，代价远大于收益。
    if (expenses.length === 0) return;
    try {
      await this.db.transaction('rw', this.db.expenses, async () => {
        // 只清理**缓存行**：这张表同时存本地自记账，误删等于删用户数据。
        const existing = await this.db.expenses.where('plan_id').equals(planId).toArray();
        const stale = existing.filter((row) => row.origin === 'cache').map((row) => row.id);
        if (stale.length > 0) await this.db.expenses.bulkDelete(stale);
        await this.db.expenses.bulkPut(
          expenses.map((expense) => ({
            id: expense.id,
            plan_id: planId,
            expense,
            // 必须标记来源：这张表同时存放「本地自记」与「服务端缓存」，
            // 没有这个标记，合并功能会把服务端账单当成待合并数据再创建一遍。
            origin: 'cache' as const,
          })),
        );
      });
    } catch {
      // 缓存写失败不影响主流程（例如隐私模式下 IndexedDB 不可用）
    }
  }

  /**
   * 读取本地缓存的账单。
   *
   * @param planId 计划 id
   * @returns 缓存账单（按日期升序）
   */
  private async cachedExpenses(planId: string): Promise<Expense[]> {
    try {
      const rows = await this.db.expenses.where('plan_id').equals(planId).toArray();
      return rows
        .map((row) => row.expense)
        .sort((a, b) =>
          a.occurred_on === b.occurred_on
            ? a.id.localeCompare(b.id)
            : a.occurred_on.localeCompare(b.occurred_on),
        );
    } catch {
      return [];
    }
  }

  /**
   * 队列里待推送的「新建账单」投影。
   *
   * @param planId 计划 id
   * @returns 待同步账单
   */
  private async pendingExpenses(planId: string): Promise<Expense[]> {
    try {
      const rows = await this.db.outbox.where('plan_id').equals(planId).toArray();
      return rows
        .filter((row) => row.entity === 'expense' && row.op === 'create')
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((row) => expenseFromOutboxRow(row))
        .filter((expense): expense is Expense => expense !== null);
    } catch {
      return [];
    }
  }

  /**
   * 新建账单（远端模式：**先入队，再尝试推送**）。
   *
   * 即使推送失败也不抛错 —— 条目已经在队列里，UI 用 `pending-expense:` 前缀
   * 标记为「待同步」，联网后由引擎自动补上。
   *
   * @param planId 计划 id
   * @param input 入参
   * @returns 账单视图（id 带待同步前缀；推送成功后会被服务端真实行取代）
   */
  async createExpense(planId: string, input: CreateExpenseInput): Promise<Expense> {
    assertExpenseInput(input);
    const owner = getSessionUserId();
    if (!owner) {
      // 没有身份就不入队：条目没有归属，换账号后必然记错账
      throw new Error('请先登录后再记账');
    }

    const row = await enqueue(this.db, {
      owner_user_id: owner,
      entity: 'expense',
      op: 'create',
      plan_id: planId,
      payload: {
        plan_id: planId,
        occurred_on: input.occurred_on,
        category: input.category,
        payment_method: input.payment_method,
        payer_id: input.payer_id,
        amount: input.amount,
        unit_basis: input.unit_basis,
        split_mode: 'equal',
        participants: [...input.participants],
        ...(input.note ? { note: input.note } : {}),
      },
    });

    const view = expenseFromOutboxRow(row) ?? buildExpense(row.client_mutation_id, input);
    // 有网就立刻推；没网就留在队列里，顶栏徽标会显示「待同步 N」
    await getAppSyncEngine().flush();
    return view;
  }

  createShareLink(planId: string, input: CreateShareLinkInput): Promise<ShareLink> {
    return this.client.createShareLink(planId, input);
  }

  getPublicShare(token: string, password?: string): Promise<PublicSharePayload> {
    return this.client.getPublicShare(token, password);
  }

  importItinerary(planId: string, input: ImportRequestInput): Promise<ImportResult> {
    return this.client.importItinerary(planId, input);
  }
}

/* ── 本地实现 ───────────────────────────────────────────── */

/** 本地身份邮箱（`SessionUser.email` 是可选的，这里单独常量避免默认参数变成 undefined）。 */
const LOCAL_EMAIL = 'local@tripatlas.dev';

/** 本地身份（本机自用，没有账号体系，也没有任何预置数据）。 */
const LOCAL_USER: SessionUser = {
  id: 'local-user-owner',
  display_name: '本机用户',
  email: LOCAL_EMAIL,
  platform_role: 'user',
};

/** 本地模式令牌前缀（明确区分于服务端 Bearer 令牌）。 */
const LOCAL_TOKEN_PREFIX = 'local-session:';

/**
 * 构造本地模式会话（**不需要账号密码**）。
 *
 * 本地模式是「离线自用」：数据只在设备上，没有可校验的身份主体，
 * 因此这里直接给一个本机身份。真正的身份校验只发生在连接服务端时。
 *
 * @param email 可选的展示用邮箱（缺省用本机身份邮箱）
 * @returns 登录响应（合成令牌 + 本地用户）
 */
export function createLocalSession(email: string = LOCAL_EMAIL): LoginResponse {
  return { token: `${LOCAL_TOKEN_PREFIX}${email}`, user: { ...LOCAL_USER, email } };
}

/** 走 Dexie 的仓储（本地模式）。 */
export class LocalRepository implements TripRepository {
  readonly mode: RuntimeMode = 'local';

  private readonly db: TripAtlasLocalDb;

  constructor(db: TripAtlasLocalDb = localDb) {
    this.db = db;
  }

  async login(email: string, password: string): Promise<LoginResponse> {
    if (!email.includes('@')) {
      throw new Error('请输入合法的邮箱地址');
    }
    if (password.length < 6) {
      throw new Error('密码至少 6 位');
    }
    return createLocalSession(email);
  }

  async getMe(): Promise<SessionUser> {
    return LOCAL_USER;
  }

  async listPlans(): Promise<PlanSummary[]> {
    const rows = await this.db.plans.toArray();
    return rows.map((row) => toPlanSummary(row));
  }

  async getPlan(planId: string): Promise<PlanDetail> {
    const row = await this.db.plans.get(planId);
    if (!row) throw new Error('计划不存在');
    return { ...toPlanSummary(row), capabilities: row.capabilities, itinerary: row.itinerary };
  }

  async getItinerary(planId: string): Promise<TripData> {
    const plan = await this.getPlan(planId);
    return plan.itinerary;
  }

  /**
   * 新建本地计划。
   *
   * 【为什么必须能建】产品**不预置任何演示计划**，本地库从空开始；
   * 没有这个入口，用户第一次进来就没有任何可操作的对象。
   *
   * 【建什么】计划行 + owner 成员 + **空行程骨架**（`days: []`，不含任何
   * 地点/账单/预算）—— 行程内容由用户导入，账单由用户自己记。
   *
   * @param input 计划入参
   * @returns 计划摘要
   */
  async createPlan(input: CreatePlanInput): Promise<PlanSummary> {
    const name = input.name.trim();
    if (!name) throw new Error('请填写计划名称');

    const now = new Date().toISOString();
    const id = `local-plan-${Date.now()}`;
    const headcount = input.headcount && input.headcount > 0 ? Math.floor(input.headcount) : 1;
    const days = resolveDays(input);
    const itinerary = buildEmptyItinerary({ ...input, name, headcount, days });

    const owner: Member = {
      id: `local-member-${id}`,
      user_id: LOCAL_USER.id,
      plan_id: id,
      display_name: '我',
      role: 'owner',
      contact: 'none',
      joined_at: now,
      status: 'active',
    };

    await this.db.transaction('rw', [this.db.plans, this.db.members], async () => {
      await this.db.plans.put({
        id,
        name,
        subtitle: itinerary.subtitle,
        origin: itinerary.meta.origin,
        destinations: itinerary.meta.destinations,
        headcount,
        status: 'active',
        created_at: now,
        updated_at: now,
        capabilities: ['C01', 'C02', 'C03', 'C05', 'C08', 'C10', 'C12', 'C13'],
        itinerary,
      });
      await this.db.members.put({ id: owner.id, plan_id: id, member: owner });
    });

    return {
      id,
      name,
      subtitle: itinerary.subtitle,
      origin: itinerary.meta.origin,
      destinations: itinerary.meta.destinations,
      headcount,
      headcount_pending: 0,
      status: 'active',
      created_at: now,
      updated_at: now,
    };
  }

  /**
   * 更新本地计划的基础资料。
   *
   * 同时把 `itinerary.meta` 里的出发地 / 目的地 / 人数同步过去 ——
   * 行程页的副标题与「N 人」口径读的是 meta，不同步会出现两套数字。
   */
  async updatePlan(planId: string, patch: CreatePlanInput): Promise<void> {
    const row = await this.db.plans.get(planId);
    if (!row) throw new Error('计划不存在');

    const name = patch.name?.trim() || row.name;
    const origin = patch.origin !== undefined ? patch.origin.trim() : row.origin;
    const destinations = patch.destinations ?? row.destinations;
    const headcount =
      patch.headcount && patch.headcount > 0 ? Math.floor(patch.headcount) : row.headcount;
    const meta = { ...row.itinerary.meta };
    meta.origin = origin ?? '';
    meta.destinations = destinations;
    meta.travelers = headcount;
    // 日期只改「展示口径」：行程日的数量由行程内容决定，不在这里增删。
    if (patch.start_date) meta.date_from = patch.start_date;
    if (patch.end_date) meta.date_to = patch.end_date;

    await this.db.plans.put({
      ...row,
      name,
      origin: origin ?? '',
      destinations,
      headcount,
      itinerary: { ...row.itinerary, title: name, meta },
      updated_at: new Date().toISOString(),
    });
  }

  async listMembers(planId: string): Promise<Member[]> {
    const rows = await this.db.members.where('plan_id').equals(planId).toArray();
    return rows.map((row) => row.member);
  }

  async listExpenses(planId: string): Promise<Expense[]> {
    const rows = await this.db.expenses.where('plan_id').equals(planId).toArray();
    return rows
      .map((row) => row.expense)
      .sort((a, b) => (a.occurred_on === b.occurred_on ? a.id.localeCompare(b.id) : a.occurred_on.localeCompare(b.occurred_on)));
  }

  async createExpense(planId: string, input: CreateExpenseInput): Promise<Expense> {
    assertExpenseInput(input);
    const expense = buildExpense(`local-expense-${Date.now()}`, input);
    await this.db.expenses.put({ id: expense.id, plan_id: planId, expense });
    return expense;
  }

  async createShareLink(planId: string, input: CreateShareLinkInput): Promise<ShareLink> {
    const id = `local-share-${planId}-${Date.now()}`;
    const link: ShareLink = {
      id,
      token: `${id}`,
      plan_id: planId,
      include_budget: input.include_budget,
      show_members: input.show_members,
      include_notes: input.include_notes,
      revoked: false,
      created_by: 'local-member-owner',
      ...(input.expires_at ? { expires_at: input.expires_at } : {}),
      ...(input.max_views !== undefined ? { max_views: input.max_views } : {}),
    };
    await this.db.shares.put({ id, plan_id: planId, token: link.token, link });
    return link;
  }

  async getPublicShare(token: string, password?: string): Promise<PublicSharePayload> {
    const shareRow = await this.db.shares.where('token').equals(token).first();
    if (!shareRow) throw new Error('分享链接不存在或已失效');
    if (shareRow.link.revoked) throw new Error('分享链接已撤销');
    if (shareRow.link.password_hash && password !== shareRow.link.password_hash) {
      throw new Error('访问密码不正确');
    }

    const planRow = await this.db.plans.get(shareRow.link.plan_id);
    if (!planRow) throw new Error('分享链接对应的计划不存在');

    const trip = planRow.itinerary;
    return {
      plan_public: {
        name: planRow.name,
        subtitle: planRow.subtitle,
        origin: planRow.origin,
        destinations: planRow.destinations,
        days: trip.meta.days,
        nights: trip.meta.nights,
      },
      itinerary: trip,
      budget_items: shareRow.link.include_budget ? trip.budget_items : [],
      public_meta: {
        include_budget: shareRow.link.include_budget,
        show_members: shareRow.link.show_members,
        include_notes: shareRow.link.include_notes,
        generated_at: new Date().toISOString(),
      },
    };
  }

  async importItinerary(planId: string, input: ImportRequestInput): Promise<ImportResult> {
    const result = parseImport(input.payload);
    if (!result.payload) {
      throw new Error(`导入失败（${result.level}）：未解析出可导入的行程数据`);
    }
    const row = await this.db.plans.get(planId);
    if (!row) throw new Error('计划不存在');
    // 导入只替换行程内容：名称 / 出发地 / 目的地以计划为准（不被文件里的值顶掉）。
    const merged = mergeImportedTrip(
      { name: row.name, origin: row.origin, destinations: row.destinations },
      result.payload.trip,
    );
    await this.db.plans.put({
      ...row,
      itinerary: merged.trip,
      updated_at: new Date().toISOString(),
    });
    return { version_id: `local-version-${Date.now()}`, issues: result.issues };
  }
}

/**
 * 按起止日期推算天数（与平台 Web 端 `daysBetween()` 同口径：首尾都算）。
 *
 * @param input 计划入参
 * @returns 天数（推算不出时为 0）
 */
function resolveDays(input: CreatePlanInput): number {
  if (typeof input.days === 'number' && Number.isFinite(input.days) && input.days > 0) {
    return Math.floor(input.days);
  }
  if (!input.start_date || !input.end_date) return 0;
  const start = Date.parse(`${input.start_date}T00:00:00Z`);
  const end = Date.parse(`${input.end_date}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return 0;
  return Math.round((end - start) / 86400000) + 1;
}

/**
 * 构造一份**空行程骨架**。
 *
 * 【红线】这里只构造空数据（`days` / `places` / `budget_items` 全空），
 * 不实现任何业务规则；行程内容只能来自用户导入。
 *
 * @param input 计划入参（name / headcount / days 已规整）
 * @returns 空 `TripData`
 */
function buildEmptyItinerary(input: {
  name: string;
  origin?: string;
  destinations?: string[];
  start_date?: string;
  end_date?: string;
  headcount: number;
  days: number;
}): TripData {
  const destinations = input.destinations ?? [];
  const days = input.days;
  const origin = input.origin ?? '';
  const range =
    input.start_date && input.end_date ? `${input.start_date} ~ ${input.end_date}` : '日期待定';
  return {
    contract_version: CONTRACT_VERSION,
    renderer_version: RENDERER_VERSION,
    title: input.name,
    subtitle: [origin, destinations.join(' · '), `${days || '待定'} 天`, range]
      .filter((part) => part !== '')
      .join(' · '),
    meta: {
      travelers: input.headcount,
      origin,
      destinations: [...destinations],
      date_from: input.start_date ?? '',
      date_to: input.end_date ?? '',
      days,
      nights: days > 0 ? days - 1 : 0,
    },
    overview: { kpis: [], route: [], decisions: [] },
    stays: [],
    reminders: [],
    days: [],
    places: [],
    place_infos: {},
    ratings: {},
    meals: {},
    segments: [],
    transit_details: {},
    budget_items: [],
  };
}

/** 本地计划行 → 计划摘要。 */
function toPlanSummary(row: {
  id: string;
  name: string;
  subtitle: string;
  origin: string;
  destinations: string[];
  headcount: number;
  status: 'active' | 'archived';
  created_at: string;
  updated_at: string;
}): PlanSummary {
  return {
    id: row.id,
    name: row.name,
    subtitle: row.subtitle,
    origin: row.origin,
    destinations: row.destinations,
    headcount: row.headcount,
    headcount_pending: 0,
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/* ── 工厂 ───────────────────────────────────────────────── */

let repository: TripRepository | null = null;

/** 当前单例对应的连接版本号（-1 = 尚未创建）。 */
let repositoryRevision = -1;

/**
 * 获取当前仓储实例（单例）。
 *
 * 模式由**运行时连接配置**决定：已连接服务端 → 远端；否则 → 本地。
 * 连接发生变化（换服务端 / 退回本地）时自动重建，页面无需感知。
 *
 * @returns 仓储实例
 */
export function getRepository(): TripRepository {
  const revision = getConnectionRevision();
  const mode = getRuntimeMode();
  if (repository && repositoryRevision === revision && repository.mode === mode) {
    return repository;
  }
  repository =
    mode === 'remote'
      ? new RemoteRepository(new ApiClient({ getToken: getSessionToken }))
      : new LocalRepository();
  repositoryRevision = revision;
  return repository;
}

/** 重置仓储单例（连接切换 / 测试用）。 */
export function resetRepository(): void {
  repository = null;
  repositoryRevision = -1;
}
