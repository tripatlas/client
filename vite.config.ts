/**
 * Vite 配置（Capacitor 客户端）。
 * ---------------------------------------------------------------
 * 关键约束：
 *
 * 1. **API 地址不进构建产物**：服务端地址由用户在登录页运行时输入
 *    （见 `src/config/connection.ts`），构建期没有任何地址可校验。
 *    为防止「半迁移」——有人把 `VITE_API_BASE_URL` 又写回 `.env` 却以为生效 ——
 *    本配置注册了一个守卫：**构建时发现该变量非空直接失败**。
 * 2. **`base: './'`**：Capacitor 把 web 资产装进 WebView（`https://localhost`），
 *    相对路径才能保证离线也能加载到 JS/CSS。
 * 3. **共享包只消费不复制**：`@tripatlas/shared` 走 npm 依赖解析，
 *    本仓库不内联任何渲染器 / 算法源码。
 */
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * 守卫：拒绝已移除的 `VITE_API_BASE_URL`。
 *
 * 【为什么必须硬失败】`VITE_` 变量会被静态内联，如果它还在 `.env` 里，
 * 运维会以为「填了地址就生效」，而实际代码根本不读它 —— 结果是一个
 * 永远连不上的包，且没有任何报错。宁可构建失败，也不要产出误导性的产物。
 *
 * @param strict 是否严格（build = true；dev 只告警）
 */
function legacyApiEnvGuard(strict: boolean): Plugin {
  return {
    name: 'tripatlas:legacy-api-env-guard',
    configResolved(config) {
      const value = config.env.VITE_API_BASE_URL;
      if (typeof value !== 'string' || value.trim() === '') return;
      const message =
        '[tripatlas-client] VITE_API_BASE_URL 已移除：服务端地址改为登录页运行时输入。' +
        '请从 .env / .env.local 中删除该变量（见 src/config/connection.ts）。';
      if (strict) throw new Error(message);
      console.warn(message);
    },
  };
}

export default defineConfig(({ command }) => {
  const strict = command === 'build';

  return {
    // Capacitor 的 WebView 从本地 scheme 加载资产，必须用相对路径。
    base: './',
    plugins: [react(), legacyApiEnvGuard(strict)],
    resolve: {
      alias: {
        '@': new URL('./src', import.meta.url).pathname.replace(/\\/g, '/'),
      },
    },
    server: {
      port: 5174,
      strictPort: false,
      host: true,
      // 开发期转发：仅当用户把服务端地址填成 dev server 自身
      // （如 `localhost:5174`，靠代理转发到 8080）时才会用到。
      // 端口取服务端权威默认值 8080（服务端 `PORT` 的默认值）。
      proxy: {
        '/api': {
          target: 'http://127.0.0.1:8080',
          changeOrigin: true,
        },
      },
    },
    preview: {
      port: 4174,
      strictPort: false,
    },
    build: {
      outDir: 'dist',
      sourcemap: true,
      // 目标为 ES2019：兼容 Android WebView（Chrome 60+）。
      target: 'es2019',
      chunkSizeWarningLimit: 1500,
    },
  };
});
