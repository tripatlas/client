/// <reference types="vite/client" />

/**
 * 客户端的环境变量声明。
 * ---------------------------------------------------------------
 * 唯一允许出现的服务端地址变量是 `VITE_API_BASE_URL`；
 * 留空 = 本地模式（Dexie + 内置 fixture）。
 */
interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_AMAP_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
