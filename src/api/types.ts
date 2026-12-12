/**
 * 客户端与服务端之间的 DTO 定义。
 * ---------------------------------------------------------------
 * 【边界】这里只描述**传输结构**，不描述业务规则。
 * 行程域实体（TripData / Expense / Member / ShareLink …）一律直接复用
 * `@tripatlas/shared/types` 的类型定义 —— **不另建一套**。
 */
import type { BudgetItem, ShareLink, TripData } from '@tripatlas/shared/types';
import type { ImportIssue } from '@tripatlas/shared/parser';

/** 登录用户（平台级主体）。 */
export interface SessionUser {
  /** 用户 id。 */
  id: string;
  /** 展示名。 */
  display_name: string;
  /** 邮箱（展示时脱敏）。 */
  email?: string;
  /** 平台角色。 */
  platform_role?: 'user' | 'super_admin';
}

/** 登录响应。 */
export interface LoginResponse {
  /** 会话令牌（Bearer）。 */
  token: string;
  /** 当前用户。 */
  user: SessionUser;
}

/** 计划摘要（列表接口只返回摘要字段，API-5）。 */
export interface PlanSummary {
  id: string;
  name: string;
  subtitle?: string;
  origin?: string;
  destinations: string[];
  headcount?: number;
  headcount_pending?: number;
  status: 'active' | 'archived';
  created_at: string;
  updated_at: string;
}

/** 新建计划的入参（本地模式与远端模式共用）。 */
export interface CreatePlanInput {
  /** 计划名称（必填）。 */
  name: string;
  /** 出发地。 */
  origin?: string;
  /** 目的地列表。 */
  destinations?: string[];
  /** 出行人数（≥ 1，缺省 1）。 */
  headcount?: number;
  /** 出发日期（YYYY-MM-DD，可空）。 */
  start_date?: string;
  /** 返回日期（YYYY-MM-DD，可空）。 */
  end_date?: string;
  /** 天数（不填则按起止日期推算，仍算不出则 0）。 */
  days?: number;
}

/** 计划详情。 */
export interface PlanDetail extends PlanSummary {
  /** 当前用户的计划级能力清单（C01–C15）。 */
  capabilities: string[];
  /** 最新版本的行程数据。 */
  itinerary: TripData;
}

/** 分享页对外暴露的计划信息（白名单字段）。 */
export interface PublicPlanPayload {
  name: string;
  subtitle?: string;
  origin?: string;
  destinations: string[];
  days: number;
  nights: number;
}

/** 分享接口的响应体（字段集固定为这四组，与平台仓的服务端约定一致）。 */
export interface PublicSharePayload {
  plan_public: PublicPlanPayload;
  itinerary: TripData;
  budget_items: BudgetItem[];
  public_meta: {
    include_budget: boolean;
    show_members: boolean;
    include_notes: boolean;
    generated_at: string;
  };
}

/** 创建分享链接的入参。 */
export interface CreateShareLinkInput {
  include_budget: boolean;
  show_members: boolean;
  include_notes: boolean;
  expires_at?: string;
  password?: string;
  max_views?: number;
}

/** 导入请求体（只提交行程域）。 */
export interface ImportRequestInput {
  /** 待导入的原始载荷（AI 产出的 HTML / JSON）。 */
  payload: string;
  /** 导入级别 L0–L3。 */
  import_level: 'L0' | 'L1' | 'L2' | 'L3';
  /** 幂等键。 */
  client_mutation_id: string;
}

/** 导入结果。 */
export interface ImportResult {
  /** 新建的行程版本 id。 */
  version_id: string;
  /** 预检问题列表。 */
  issues: ImportIssue[];
}

/** 分享链接（服务端实体）。 */
export type { ShareLink };
