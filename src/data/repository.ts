/**
 * 仓储层（Repository）—— 页面与后端之间的唯一抽象。
 * ---------------------------------------------------------------
 * 两种实现，接口完全一致：
 *
 * | 实现 | 触发条件 | 数据来源 |
 * |---|---|---|
 * | `RemoteRepository` | `VITE_API_BASE_URL` 非空 | 平台仓的 HTTP API |
 * | `LocalRepository`  | `VITE_API_BASE_URL` 为空 / 后端不可用 | Dexie（IndexedDB）+ 内置 fixture |
 *
 * 【边界】仓储层只搬运数据；金额、分摊、结算、阶段、渲染**一律**来自
 * `@tripatlas/shared`，本地模式也不例外（种子账单的份额用共享包的 `splitEqual` 生成）。
 */
import type { Expense, Member, ShareLink, TripData } from '@tripatlas/shared/types';
import { parseImport } from '@tripatlas/shared/parser';

import { ApiClient } from '../api/client';
import type {
  CreateShareLinkInput,
  ImportRequestInput,
  ImportResult,
  LoginResponse,
  PlanDetail,
  PlanSummary,
  PublicSharePayload,
  SessionUser,
} from '../api/types';
import { getRuntimeMode, type RuntimeMode } from '../config/env';
import { ensureSeeded, localDb, type TripAtlasLocalDb } from '../db/local';
import { getSessionToken } from '../state/sessionStore';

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
  /** 行程数据。 */
  getItinerary(planId: string): Promise<TripData>;
  /** 成员列表。 */
  listMembers(planId: string): Promise<Member[]>;
  /** 账单列表。 */
  listExpenses(planId: string): Promise<Expense[]>;
  /** 创建分享链接。 */
  createShareLink(planId: string, input: CreateShareLinkInput): Promise<ShareLink>;
  /** 分享页数据。 */
  getPublicShare(token: string, password?: string): Promise<PublicSharePayload>;
  /** 导入新版本行程。 */
  importItinerary(planId: string, input: ImportRequestInput): Promise<ImportResult>;
}

/* ── 远端实现 ───────────────────────────────────────────── */

/** 走 HTTP API 的仓储。 */
export class RemoteRepository implements TripRepository {
  readonly mode: RuntimeMode = 'remote';

  private readonly client: ApiClient;

  constructor(client: ApiClient) {
    this.client = client;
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

  getItinerary(planId: string): Promise<TripData> {
    return this.client.getItinerary(planId);
  }

  listMembers(planId: string): Promise<Member[]> {
    return this.client.listMembers(planId);
  }

  listExpenses(planId: string): Promise<Expense[]> {
    return this.client.listExpenses(planId);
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

/** 本地演示用户。 */
const LOCAL_USER: SessionUser = {
  id: 'local-user-owner',
  display_name: '本地演示用户',
  email: 'local@tripatlas.dev',
  platform_role: 'user',
};

/** 本地模式令牌前缀（明确区分于服务端 Bearer 令牌）。 */
const LOCAL_TOKEN_PREFIX = 'local-session:';

/** 走 Dexie 的仓储（本地模式）。 */
export class LocalRepository implements TripRepository {
  readonly mode: RuntimeMode = 'local';

  private readonly db: TripAtlasLocalDb;

  constructor(db: TripAtlasLocalDb = localDb) {
    this.db = db;
  }

  private async ready(): Promise<void> {
    await ensureSeeded(this.db);
  }

  async login(email: string, password: string): Promise<LoginResponse> {
    if (!email.includes('@')) {
      throw new Error('请输入合法的邮箱地址');
    }
    if (password.length < 6) {
      throw new Error('密码至少 6 位');
    }
    return { token: `${LOCAL_TOKEN_PREFIX}${email}`, user: { ...LOCAL_USER, email } };
  }

  async getMe(): Promise<SessionUser> {
    return LOCAL_USER;
  }

  async listPlans(): Promise<PlanSummary[]> {
    await this.ready();
    const rows = await this.db.plans.toArray();
    return rows.map((row) => toPlanSummary(row));
  }

  async getPlan(planId: string): Promise<PlanDetail> {
    await this.ready();
    const row = await this.db.plans.get(planId);
    if (!row) throw new Error('计划不存在');
    return { ...toPlanSummary(row), capabilities: row.capabilities, itinerary: row.itinerary };
  }

  async getItinerary(planId: string): Promise<TripData> {
    const plan = await this.getPlan(planId);
    return plan.itinerary;
  }

  async listMembers(planId: string): Promise<Member[]> {
    await this.ready();
    const rows = await this.db.members.where('plan_id').equals(planId).toArray();
    return rows.map((row) => row.member);
  }

  async listExpenses(planId: string): Promise<Expense[]> {
    await this.ready();
    const rows = await this.db.expenses.where('plan_id').equals(planId).toArray();
    return rows
      .map((row) => row.expense)
      .sort((a, b) => (a.occurred_on === b.occurred_on ? a.id.localeCompare(b.id) : a.occurred_on.localeCompare(b.occurred_on)));
  }

  async createShareLink(planId: string, input: CreateShareLinkInput): Promise<ShareLink> {
    await this.ready();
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
    await this.ready();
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
    await this.ready();
    const result = parseImport(input.payload);
    if (!result.payload) {
      throw new Error(`导入失败（${result.level}）：未解析出可导入的行程数据`);
    }
    const row = await this.db.plans.get(planId);
    if (!row) throw new Error('计划不存在');
    await this.db.plans.put({
      ...row,
      itinerary: result.payload.trip,
      updated_at: new Date().toISOString(),
    });
    return { version_id: `local-version-${Date.now()}`, issues: result.issues };
  }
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

/**
 * 获取当前仓储实例（单例）。
 *
 * 模式由 `VITE_API_BASE_URL` 决定：非空 → 远端；空 → 本地。
 */
export function getRepository(): TripRepository {
  if (repository) return repository;
  repository =
    getRuntimeMode() === 'remote'
      ? new RemoteRepository(new ApiClient({ getToken: getSessionToken }))
      : new LocalRepository();
  return repository;
}

/** 重置仓储单例（测试用）。 */
export function resetRepository(): void {
  repository = null;
}
