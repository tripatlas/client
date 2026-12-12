/**
 * 导入合并规则（App 适配层）。
 * ---------------------------------------------------------------
 * 规则本体在共享包 `@tripatlas/shared/merge`（**唯一实现**，Web 端同一份），
 * 这里只做一件事：把本地计划行适配成共享包的 `PlanBasics`。
 */

import { mergeImportedTrip as mergeShared, type ImportMergeResult } from '@tripatlas/shared/merge';
import type { TripData } from '@tripatlas/shared/types';

export type { ImportMergeResult };

/** 计划侧基础资料（本地行的子集）。 */
export interface PlanBasicsInput {
  /** 计划名称。 */
  name: string;
  /** 出发地。 */
  origin?: string;
  /** 目的地。 */
  destinations?: string[];
}

/**
 * 把导入的行程与计划基础资料合并（导入不覆盖计划资料）。
 *
 * @param plan 本地计划行
 * @param trip 导入解析出的行程
 * @returns 合并后的行程 + 提示
 */
export function mergeImportedTrip(plan: PlanBasicsInput, trip: TripData): ImportMergeResult {
  return mergeShared(
    { title: plan.name, origin: plan.origin, destinations: plan.destinations },
    trip,
  );
}
