/**
 * Capacitor 配置（安卓 / 跨平台客户端壳）。
 * ---------------------------------------------------------------
 * 【铁律】`webDir: 'dist'` 指向 Vite 的构建产物；产物里的行程 HTML 一律来自
 * `@tripatlas/shared` 的 `renderTripHtml`，本仓库不生成任何行程内容模板。
 *
 * 说明：
 * - `androidScheme: 'https'` 让 WebView 的 origin 变成 `https://localhost`，
 *   与浏览器行为一致（localStorage / IndexedDB 的同源判定更接近真机）；
 *   代价是访问 `http://` 的本地 API 需要额外的 cleartext 白名单，
 *   见 `docs/android-生成指南.md`。
 * - `SplashScreen` / `Keyboard` / `StatusBar` 只做**平台适配**，
 *   不含任何业务逻辑（平台适配层）。
 */
import type { CapacitorConfig } from '@capacitor/cli';
import { KeyboardResize } from '@capacitor/keyboard';

const config: CapacitorConfig = {
  appId: 'com.tripatlas.client',
  appName: 'TripAtlas',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    // WebView 内不启用混合内容；http API 需在 AndroidManifest 中显式放行。
    cleartext: false,
  },
  android: {
    // 允许在 WebView 中访问 file:// 之外的 https 资源；不放开混合内容。
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: true,
  },
  plugins: {
    Keyboard: {
      resize: KeyboardResize.Native,
      resizeOnFullScreen: true,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#0f766e',
      overlaysWebView: false,
    },
    SplashScreen: {
      launchShowDuration: 600,
      backgroundColor: '#0f766e',
      showSpinner: false,
    },
  },
};

export default config;
