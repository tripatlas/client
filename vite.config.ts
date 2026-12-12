/**
 * Vite 配置（Capacitor 客户端）。
 * ---------------------------------------------------------------
 * 关键约束：
 *
 * 1. **API 地址不硬编码**：一律读 `VITE_API_BASE_URL`；留空 = 本地模式
 *    （Dexie + 内置 fixture）。构建时对非 https 的非本地地址**直接失败**，
 *    防止把测试地址误发到生产（「生产 URL 校验」）。
 * 2. **`base: './'`**：Capacitor 把 web 资产装进 WebView（`https://localhost`），
 *    相对路径才能保证离线也能加载到 JS/CSS。
 * 3. **共享包只消费不复制**：`@tripatlas/shared` 走 npm 依赖解析，
 *    本仓库不内联任何渲染器 / 算法源码。
 */
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

import { assertApiBaseUrl } from './src/config/apiBaseUrl';

/**
 * 构建期校验插件：把 `VITE_API_BASE_URL` 的合法性检查挂到 `configResolved` 钩子上。
 *
 * @param strict 是否严格（build = true）
 */
function apiBaseUrlGuard(strict: boolean): Plugin {
  return {
    name: 'tripatlas:api-base-url-guard',
    configResolved(config) {
      const value = config.env.VITE_API_BASE_URL;
      assertApiBaseUrl(typeof value === 'string' ? value : undefined, strict);
    },
  };
}

export default defineConfig(({ command }) => {
  const strict = command === 'build';

  return {
    // Capacitor 的 WebView 从本地 scheme 加载资产，必须用相对路径。
    base: './',
    plugins: [react(), apiBaseUrlGuard(strict)],
    resolve: {
      alias: {
        '@': new URL('./src', import.meta.url).pathname.replace(/\\/g, '/'),
      },
    },
    server: {
      port: 5174,
      strictPort: false,
      host: true,
      // 相对 base URL（VITE_API_BASE_URL 留空但仍想走后端）时的转发目标。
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
