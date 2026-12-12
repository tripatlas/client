/**
 * 客户端入口。
 * ---------------------------------------------------------------
 * 启动顺序：
 * 1. 注入共享包的样式令牌（`:root`）；
 * 2. 初始化原生插件（状态栏 / 键盘）；
 * 3. 挂载 React。
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App';
import { initializePlatform } from './platform/capacitor';
import { applyDesignTokens } from './styles/tokens';
import { registerLocalDataHooks } from './sync';
import './styles/global.css';

/** 启动应用。 */
async function bootstrap(): Promise<void> {
  const container = document.getElementById('root');
  if (!container) {
    throw new Error('缺少 #root 挂载点');
  }

  applyDesignTokens();
  // 账号生命周期钩子：登出时清掉本地账单缓存（队列保留并挂起）
  registerLocalDataHooks();
  await initializePlatform();

  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void bootstrap();
