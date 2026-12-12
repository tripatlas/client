/**
 * 运行环境判定（唯一的环境变量入口）。
 * ---------------------------------------------------------------
 * 【铁律】本仓库**不硬编码任何 API 地址或端口**。
 * 后端地址一律来自 `VITE_API_BASE_URL`；留空 → 本地模式
 * （Dexie 本地库 + 内置 fixture），后端就绪后把该变量填上即可切换，
 * 无需改动任何业务代码。
 *
 * 端口的权威值在服务端（平台仓，`PORT` 默认 8080）；
 * 本文件只消费「完整的 base URL」，不推导端口。
 */

/** 读取 API base URL（去除首尾空白；留空返回空串）。 */
export function getApiBaseUrl(): string {
  return (import.meta.env.VITE_API_BASE_URL ?? '').trim();
}

/** 读取高德地图 Key（可选；留空时地图区域降级为占位 + 数据清单）。 */
export function getAmapKey(): string {
  return (import.meta.env.VITE_AMAP_KEY ?? '').trim();
}

/** 当前是否为「远端模式」（配置了 API base URL）。 */
export function isRemoteMode(): boolean {
  return getApiBaseUrl() !== '';
}

/** 运行环境模式标签，用于状态栏展示与排查。 */
export type RuntimeMode = 'remote' | 'local';

/** 返回当前运行模式。 */
export function getRuntimeMode(): RuntimeMode {
  return isRemoteMode() ? 'remote' : 'local';
}
