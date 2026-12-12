/**
 * API 客户端（本仓库唯一的网络出口）。
 * ---------------------------------------------------------------
 * 【铁律 1：地址不硬编码】base URL 一律来自**运行时连接配置**
 *   （见 `src/config/connection.ts`，由登录页输入并持久化）。
 *   未连接服务端 → 本地模式，不发任何网络请求。
 *   本文件里**没有任何端口字面量**，也**没有默认地址**。
 *
 * 【铁律 2：只做注入与传输】金额、分摊、结算、阶段、渲染**全部**来自
 *   `@tripatlas/shared`；本文件不计算任何业务量。
 *
 * 【错误模型】非 2xx 统一抛 `ApiError`（带 `status` / `code` / `details`），
 *   页面据此区分「未登录 401」「无权限 403」「未找到 404」「服务端 5xx」。
 */
import type { Expense, Member, ShareLink, TripData } from '@tripatlas/shared/types';
import type { ImportIssue } from '@tripatlas/shared/parser';

import { getApiBaseUrl } from '../config/connection';
import type { SyncMutation, SyncPullResponse, SyncPushResponse } from '../sync/types';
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
} from './types';

/** 默认超时（毫秒）。 */
const DEFAULT_TIMEOUT_MS = 15000;

/** API 错误。 */
export class ApiError extends Error {
  /** HTTP 状态码（0 = 网络层失败）。 */
  readonly status: number;
  /** 业务错误码（服务端 `code` 字段；缺省用 HTTP 状态文本）。 */
  readonly code: string;
  /** 附加信息（服务端 `details` / 原始响应体）。 */
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  /** 是否为「未登录 / 会话过期」。 */
  get isUnauthorized(): boolean {
    return this.status === 401;
  }

  /** 是否为「无权限」。 */
  get isForbidden(): boolean {
    return this.status === 403;
  }

  /** 是否为「资源不存在」。 */
  get isNotFound(): boolean {
    return this.status === 404;
  }

  /** 是否为网络层失败（后端未就绪 / 断网）。 */
  get isNetworkError(): boolean {
    return this.status === 0;
  }
}

/** 客户端构造选项。 */
export interface ApiClientOptions {
  /**
   * 固定的 base URL（测试 / 登录前的一次性探测用）。
   *
   * 缺省时**每次请求都重新读取**运行时连接配置 —— 这样用户在设置里
   * 换了服务端，已构造的客户端立刻跟着换，不需要重建。
   */
  baseUrl?: string;
  /** fetch 实现（测试注入）。 */
  fetchImpl?: typeof fetch;
  /** 超时毫秒。 */
  timeoutMs?: number;
  /** 取当前令牌（用于 `Authorization` 头）。 */
  getToken?: () => string | null;
}

/** 请求级选项。 */
export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** JSON 请求体。 */
  json?: unknown;
  /** 附加请求头。 */
  headers?: Record<string, string>;
  /** 覆盖超时。 */
  timeoutMs?: number;
  /** 覆盖令牌（分享页等匿名场景用不到）。 */
  token?: string | null;
}

/** 归一化服务端的错误响应体。 */
function readErrorPayload(payload: unknown): {
  code: string;
  message: string;
  details?: unknown;
} {
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    const code = typeof record.code === 'string' ? record.code : '';
    const message =
      typeof record.message === 'string'
        ? record.message
        : typeof record.error === 'string'
          ? record.error
          : '';
    return {
      code,
      message,
      details: record.details ?? record.errors ?? undefined,
    };
  }
  return { code: '', message: '', details: undefined };
}

/**
 * 轻量 HTTP 客户端。
 */
export class ApiClient {
  /** 请求超时（毫秒）。 */
  readonly timeoutMs: number;

  private readonly fetchImpl: typeof fetch;
  private readonly getToken: () => string | null;
  /** base URL 解析器（固定值或运行时读取）。 */
  private readonly resolveBaseUrl: () => string;

  constructor(options: ApiClientOptions = {}) {
    const fixedBaseUrl = options.baseUrl;
    this.resolveBaseUrl =
      fixedBaseUrl === undefined
        ? () => getApiBaseUrl().replace(/\/+$/, '')
        : () => fixedBaseUrl.replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.getToken = options.getToken ?? (() => null);
  }

  /** base URL（不含尾部斜杠；为空表示本地模式）。 */
  get baseUrl(): string {
    return this.resolveBaseUrl();
  }

  /** 是否配置了远端地址（未配置 = 本地模式）。 */
  get isConfigured(): boolean {
    return this.baseUrl !== '';
  }

  /**
   * 发起请求并解析 JSON 响应。
   *
   * @param path 接口路径（以 `/` 开头，如 `/api/plans`）
   * @param options 请求选项
   * @returns 响应体（JSON）
   * @throws {ApiError} 网络失败、超时或非 2xx
   */
  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    if (!this.isConfigured) {
      throw new ApiError(0, 'LOCAL_MODE', '尚未连接服务端，当前处于本地模式');
    }

    const method = options.method ?? 'GET';
    const headers: Record<string, string> = { Accept: 'application/json', ...options.headers };
    const token = options.token === undefined ? this.getToken() : options.token;
    if (token) headers.Authorization = `Bearer ${token}`;

    let body: string | undefined;
    if (options.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.json);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? this.timeoutMs);

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body,
        signal: controller.signal,
      });
    } catch (error) {
      const aborted = error instanceof Error && error.name === 'AbortError';
      throw new ApiError(
        0,
        aborted ? 'TIMEOUT' : 'NETWORK_ERROR',
        aborted
          ? `请求超时（${options.timeoutMs ?? this.timeoutMs}ms）：${path}`
          : `无法连接后端（${this.baseUrl}）：${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      clearTimeout(timeout);
    }

    const text = await response.text();
    const payload = parseJsonSafely(text);

    if (!response.ok) {
      const { code, message, details } = readErrorPayload(payload);
      throw new ApiError(
        response.status,
        code || `HTTP_${response.status}`,
        message || `请求失败（HTTP ${response.status}）：${path}`,
        details,
      );
    }

    return payload as T;
  }

  /* ── 认证 ─────────────────────────────────────────────── */

  /**
   * 健康检查（登录前的「测试连接」用）。
   *
   * 匿名接口，超时压到 5s：这一步是给人反馈「这个地址通不通」，
   * 等 15s 才报错对输入体验太差。
   *
   * @returns 服务端健康信息
   */
  async health(): Promise<{ ok: boolean; version?: string }> {
    return this.request<{ ok: boolean; version?: string }>('/api/health', {
      token: null,
      timeoutMs: 5_000,
    });
  }

  /** 登录（邮箱 + 密码）。 */
  async login(email: string, password: string): Promise<LoginResponse> {
    return this.request<LoginResponse>('/api/auth/login', {
      method: 'POST',
      json: { email, password },
      token: null,
    });
  }

  /**
   * 注册（邮箱 + 密码 + 昵称）。
   *
   * 服务端在注册成功时**直接签发会话**，因此返回值与登录同形。
   * 角色不可由客户端指定：新账号一律普通用户，超管只能由服务端授予。
   *
   * @param input 注册入参
   * @returns 会话令牌与当前用户
   */
  async register(input: { email: string; password: string; display_name: string }): Promise<LoginResponse> {
    return this.request<LoginResponse>('/api/auth/register', {
      method: 'POST',
      json: input,
      token: null,
    });
  }

  /** 读取当前用户（用于校验会话是否仍有效）。 */
  async getMe(token?: string | null): Promise<SessionUser> {
    return this.request<SessionUser>('/api/me', { token });
  }

  /* ── 计划 ─────────────────────────────────────────────── */

  /** 我的计划列表。 */
  async listPlans(): Promise<PlanSummary[]> {
    const payload = await this.request<PlanSummary[] | { plans: PlanSummary[] }>('/api/plans');
    return Array.isArray(payload) ? payload : (payload.plans ?? []);
  }

  /**
   * 新建计划（服务端建计划 + owner 成员）。
   *
   * 入参字段名与服务端 `planFormSchema` 对齐（`start_date` / `end_date` / `headcount`），
   * 返回值是 `PlanView`，这里只取列表需要的摘要字段。
   *
   * @param input 计划入参
   * @returns 计划摘要
   */
  async createPlan(input: CreatePlanInput): Promise<PlanSummary> {
    const body = {
      name: input.name,
      ...(input.origin ? { origin: input.origin } : {}),
      ...(input.destinations && input.destinations.length > 0
        ? { destinations: input.destinations }
        : {}),
      ...(input.headcount ? { headcount: input.headcount } : {}),
      ...(input.start_date ? { start_date: input.start_date } : {}),
      ...(input.end_date ? { end_date: input.end_date } : {}),
      ...(input.days ? { days: input.days } : {}),
    };
    const plan = await this.request<{
      id: string;
      name: string;
      subtitle?: string | null;
      origin?: string | null;
      destinations?: string[];
      headcount?: number | null;
      status?: string;
      created_at: string;
      updated_at: string;
    }>('/api/plans', { method: 'POST', json: body });
    return {
      id: plan.id,
      name: plan.name,
      ...(plan.subtitle ? { subtitle: plan.subtitle } : {}),
      ...(plan.origin ? { origin: plan.origin } : {}),
      destinations: plan.destinations ?? [],
      ...(typeof plan.headcount === 'number' ? { headcount: plan.headcount } : {}),
      headcount_pending: 0,
      status: plan.status === 'archived' ? 'archived' : 'active',
      created_at: plan.created_at,
      updated_at: plan.updated_at,
    };
  }

  /**
   * 更新计划基础资料（名称 / 出发地 / 目的地 / 人数 / 日期）。
   *
   * 服务端路由 `PATCH /api/plans/:planId`；字段名与 `planPatchSchema` 对齐。
   *
   * @param planId 计划 id
   * @param input 待更新字段（只传要改的）
   */
  async updatePlan(planId: string, input: CreatePlanInput): Promise<PlanSummary> {
    const body = {
      ...(input.name ? { name: input.name } : {}),
      ...(input.origin !== undefined ? { origin: input.origin } : {}),
      ...(input.destinations ? { destinations: input.destinations } : {}),
      ...(input.headcount ? { headcount: input.headcount } : {}),
      ...(input.start_date !== undefined ? { start_date: input.start_date } : {}),
      ...(input.end_date !== undefined ? { end_date: input.end_date } : {}),
    };
    const plan = await this.request<{
      id: string;
      name: string;
      subtitle?: string | null;
      origin?: string | null;
      destinations?: string[];
      headcount?: number | null;
      status?: string;
      created_at: string;
      updated_at: string;
    }>(`/api/plans/${encodeURIComponent(planId)}`, { method: 'PATCH', json: body });
    return {
      id: plan.id,
      name: plan.name,
      ...(plan.subtitle ? { subtitle: plan.subtitle } : {}),
      ...(plan.origin ? { origin: plan.origin } : {}),
      destinations: plan.destinations ?? [],
      ...(typeof plan.headcount === 'number' ? { headcount: plan.headcount } : {}),
      headcount_pending: 0,
      status: plan.status === 'archived' ? 'archived' : 'active',
      created_at: plan.created_at,
      updated_at: plan.updated_at,
    };
  }

  /** 计划详情（含最新行程版本）。 */
  async getPlan(planId: string): Promise<PlanDetail> {
    return this.request<PlanDetail>(`/api/plans/${encodeURIComponent(planId)}`);
  }

  /** 计划最新版本的行程数据。 */
  async getItinerary(planId: string): Promise<TripData> {
    const payload = await this.request<{ itinerary: TripData } | TripData>(
      `/api/plans/${encodeURIComponent(planId)}/itinerary`,
    );
    return (payload as { itinerary?: TripData }).itinerary ?? (payload as TripData);
  }

  /** 导入新版本行程（只提交行程域）。 */
  async importItinerary(planId: string, input: ImportRequestInput): Promise<ImportResult> {
    const payload = await this.request<ImportResult & { issues?: ImportIssue[] }>(
      `/api/plans/${encodeURIComponent(planId)}/itinerary/versions`,
      { method: 'POST', json: input },
    );
    return { version_id: payload.version_id, issues: payload.issues ?? [] };
  }

  /* ── 记账域 ───────────────────────────────────────────── */

  /** 成员列表。 */
  async listMembers(planId: string): Promise<Member[]> {
    const payload = await this.request<Member[] | { members: Member[] }>(
      `/api/plans/${encodeURIComponent(planId)}/members`,
    );
    return Array.isArray(payload) ? payload : (payload.members ?? []);
  }

  /** 账单列表。 */
  async listExpenses(planId: string): Promise<Expense[]> {
    const payload = await this.request<Expense[] | { expenses: Expense[] }>(
      `/api/plans/${encodeURIComponent(planId)}/expenses`,
    );
    return Array.isArray(payload) ? payload : (payload.expenses ?? []);
  }

  /* ── 分享 ─────────────────────────────────────────────── */

  /** 创建分享链接。 */
  async createShareLink(planId: string, input: CreateShareLinkInput): Promise<ShareLink> {
    return this.request<ShareLink>(`/api/plans/${encodeURIComponent(planId)}/share-links`, {
      method: 'POST',
      json: input,
    });
  }

  /**
   * 读取分享页数据（匿名接口，不带令牌）。
   *
   * 【密码走请求头而不是 query】服务端只认 `x-share-password` 头；
   * 放在 query string 里有三个问题：① 进浏览器历史 / 反向代理访问日志 /
   * Referer，等于把密码明文留在多处；② 服务端根本不读它 → 带密码的链接
   * 在客户端**永远打不开**；③ URL 会出现在分享面板与截图里。
   */
  async getPublicShare(token: string, password?: string): Promise<PublicSharePayload> {
    return this.request<PublicSharePayload>(
      `/api/public/plans/${encodeURIComponent(token)}`,
      {
        token: null,
        ...(password ? { headers: { 'x-share-password': password } } : {}),
      },
    );
  }

  /* ── 离线同步（Y01 / Y02）─────────────────────────────── */

  /**
   * 推送本地离线变更（Y01）。
   *
   * 【幂等】每条 mutation 的 `client_mutation_id` 由客户端生成且**重试时不变**，
   * 服务端据此返回 `already_applied`，因此重复推送是安全的。
   *
   * @param mutations 变更列表（服务端单次上限 500）
   * @returns 每条的结果 + 服务端游标
   */
  async pushSync(mutations: readonly SyncMutation[]): Promise<SyncPushResponse> {
    return this.request<SyncPushResponse>('/api/sync/push', {
      method: 'POST',
      json: { mutations },
    });
  }

  /**
   * 拉取服务端变更（Y02）—— 仅返回当前用户可见范围内的数据。
   *
   * @param since 游标（ISO；空串 = 从头拉）
   * @param planId 限定计划（可空）
   * @returns 变更列表 + 新游标
   */
  async pullSync(since: string, planId?: string): Promise<SyncPullResponse> {
    const query = new URLSearchParams();
    if (since) query.set('since', since);
    if (planId) query.set('plan_id', planId);
    const suffix = query.size > 0 ? `?${query.toString()}` : '';
    return this.request<SyncPullResponse>(`/api/sync/pull${suffix}`);
  }
}

/**
 * 宽松解析 JSON：非 JSON 返回原始文本。
 *
 * @param text 响应文本
 */
function parseJsonSafely(text: string): unknown {
  if (text === '') return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}
