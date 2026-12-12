/// <reference types="vite/client" />

/**
 * 客户端的环境变量声明。
 * ---------------------------------------------------------------
 * 【注意】这里**没有**服务端地址变量。
 * 服务端地址由用户在登录页运行时输入，保存在设备存储里
 * （见 `src/config/connection.ts`）；`VITE_API_BASE_URL` 已移除。
 */
interface ImportMetaEnv {
  /** 高德地图 Key（可选；留空时地图区域降级为占位）。 */
  readonly VITE_AMAP_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
