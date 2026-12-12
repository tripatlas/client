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
  /* 底色与表面 */
  '--app-bg': '#f4f7f9',
  '--app-surface': '#ffffff',
  '--app-surface-2': '#f8fafc',
  '--app-ink': '#101828',
  '--app-sub': '#5b6b7c',
  '--app-muted': '#8a97a6',
  '--app-line': '#e4eaf0',
  '--app-line-strong': '#cfd8e3',
  /* 品牌与语义色（与渲染器 --accent 同源） */
  '--app-accent': '#0f766e',
  '--app-accent-soft': '#e8f3f1',
  '--app-accent-ink': '#ffffff',
  '--app-warn': '#b45309',
  '--app-warn-soft': '#fff7ed',
  '--app-danger': '#b42318',
  '--app-danger-soft': '#fef3f2',
  /* 形状 */
  '--app-radius': '16px',
  '--app-radius-sm': '10px',
  '--app-radius-xs': '8px',
  /* 阴影三档 */
  '--app-shadow-sm': '0 1px 2px rgba(16,24,40,.05),0 1px 3px rgba(16,24,40,.06)',
  '--app-shadow-md': '0 4px 12px rgba(16,24,40,.08),0 2px 4px rgba(16,24,40,.04)',
  '--app-shadow-lg': '0 18px 44px rgba(16,24,40,.16),0 6px 14px rgba(16,24,40,.08)',
  /* 布局 */
  '--app-header-height': '56px',
  '--app-tabbar-height': '58px',
  '--app-gutter': '14px',
  '--app-ease': 'cubic-bezier(.2,.8,.2,1)',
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

/** 导出宿主令牌表（预留：供测试断言「没有自造渲染器令牌」，当前无用例引用）。 */
export const APP_TOKEN_ENTRIES: ReadonlyArray<readonly [string, string]> = Object.entries(APP_TOKENS);
