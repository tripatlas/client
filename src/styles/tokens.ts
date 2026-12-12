/**
 * 样式令牌注入（**唯一真源在共享包**）。
 * ---------------------------------------------------------------
 * 本仓库**不定义第二套 `--tr-*` 令牌**：所有基础色 / 圆角 / 尺寸令牌
 * 都在运行时从 `@tripatlas/shared/styles` 的 `BASE_TOKENS` 注入到
 * `:root`，保证「App 内渲染」「导出 HTML」「Web 端」三处配色完全一致。
 *
 * App 外壳自身的布局变量（`--app-*`）是**宿主布局**所需，与渲染器令牌
 * 物理分离，不参与渲染器指纹计算。
 */
import { BASE_TOKENS } from '@tripatlas/shared/styles';

/** 宿主外壳专用令牌（不覆盖渲染器令牌名）。 */
const APP_TOKENS: Readonly<Record<string, string>> = {
  '--app-bg': '#eef2f6',
  '--app-surface': '#ffffff',
  '--app-ink': '#1f2933',
  '--app-sub': '#64748b',
  '--app-line': '#dbe3ec',
  '--app-accent': '#0f766e',
  '--app-accent-ink': '#ffffff',
  '--app-warn': '#b45309',
  '--app-danger': '#b91c1c',
  '--app-radius': '12px',
  '--app-radius-sm': '8px',
  '--app-header-height': '52px',
  '--app-tabbar-height': '56px',
};

/**
 * 把共享包令牌表 + 宿主令牌注入到指定元素（默认 `document.documentElement`）。
 *
 * @param target 目标元素
 */
export function applyDesignTokens(target: HTMLElement | null = document.documentElement): void {
  if (!target) return;
  for (const [name, value] of Object.entries(BASE_TOKENS)) {
    target.style.setProperty(name, value);
  }
  for (const [name, value] of Object.entries(APP_TOKENS)) {
    target.style.setProperty(name, value);
  }
}

/** 导出宿主令牌表（供测试断言「没有自造渲染器令牌」）。 */
export const APP_TOKEN_ENTRIES: ReadonlyArray<readonly [string, string]> = Object.entries(APP_TOKENS);
