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

/**
 * 是否开启 WebView 远程调试。
 *
 * 【为什么默认关】`webContentsDebuggingEnabled` 打开时，任何拿到设备的人都能用
 * `adb` / Chrome DevTools 直接 dump WebView 的 localStorage 与 IndexedDB ——
 * 而本应用的 Bearer 令牌和离线账单就在那里。
 *
 * 【为什么是「显式开」而不是「显式关」】安全控制必须 **fail-closed**：
 * 早期写法是 `!isProductionBuild`（只有显式 `NODE_ENV=production` 才关），
 * 只要有人漏设环境变量，调试开关就会跟着发布包一起出去，而且**没有任何报错**。
 * 改成「只有 `CAP_DEBUG=1` 才开」后，漏设的后果是「开发时调不了」，可接受。
 *
 * 开发/联调需要 DevTools 时：`CAP_DEBUG=1 npx cap sync android`。
 * 发布构建必须**不设**该变量（见 docs/android-生成指南.md 的发布检查清单）。
 */
const debugEnabled = process.env.CAP_DEBUG === '1';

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
    // 默认关闭远程调试：开启等于把令牌与离线数据暴露给任何能连 adb 的人。
    webContentsDebuggingEnabled: debugEnabled,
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
