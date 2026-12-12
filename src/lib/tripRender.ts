/**
 * 行程渲染桥（**同源渲染的唯一入口**）。
 * ---------------------------------------------------------------
 * 【红线：同源渲染】
 * 行程内容**只有一份实现** —— `@tripatlas/shared/renderer` 的 `renderTripHtml`。
 * 本模块只做三件事：
 *
 * 1. 调用 `renderTripHtml(data, options)` 得到完整 HTML 文档；
 * 2. 把文档里的样式块做**作用域隔离**，把 body 内容交给 React 挂载；
 * 3. 激活渲染器自带的运行时脚本（筛选 / Tab / 折叠）。
 *
 * 本模块**不新增任何行程内容模板** —— 行程的 HTML 一律来自共享包。
 */
import { renderTripHtml, type RenderOptions } from '@tripatlas/shared/renderer';
import type { TripData } from '@tripatlas/shared/types';

import { scopeCss } from './cssScope';

/** 宿主的 CSS 作用域选择器。 */
export const TRIP_SCOPE = '.trip-render-host';

/** 渲染产物。 */
export interface TripRenderArtifacts {
  /** 挂载到 DOM 的片段（已移除渲染器 CSS 块，样式改为注入 `<head>`）。 */
  fragment: string;
  /** 已加作用域的渲染器 CSS（含宿主布局修正）。 */
  scopedCss: string;
  /** 全局样式令牌块（`:root{...}`），保持全局以便 App 外壳共用同一套配色。 */
  tokensCss: string;
}

/**
 * 取出 `<body>` 内层内容。
 *
 * @param documentHtml 完整 HTML 文档
 */
export function extractBodyContent(documentHtml: string): string {
  const bodyStart = documentHtml.indexOf('<body>');
  if (bodyStart === -1) return documentHtml;
  const contentStart = bodyStart + '<body>'.length;
  const bodyEnd = documentHtml.lastIndexOf('</body>');
  if (bodyEnd === -1 || bodyEnd < contentStart) return documentHtml.slice(contentStart);
  return documentHtml.slice(contentStart, bodyEnd);
}

/**
 * 取出某个 `<style id="...">…</style>` 块的内容；找不到返回 null。
 *
 * @param html HTML 文本
 * @param id 样式块 id
 */
export function extractStyleBlock(html: string, id: string): string | null {
  const pattern = new RegExp(`<style[^>]*id="${id}"[^>]*>([\\s\\S]*?)</style>`);
  const match = pattern.exec(html);
  return match?.[1] ?? null;
}

/**
 * 移除某个 `<style id="...">…</style>` 块。
 *
 * @param html HTML 文本
 * @param id 样式块 id
 */
export function removeStyleBlock(html: string, id: string): string {
  return html.replace(new RegExp(`<style[^>]*id="${id}"[^>]*>[\\s\\S]*?</style>`, 'g'), '');
}

/**
 * 构建行程渲染产物。
 *
 * @param data 行程数据（唯一真源）
 * @param options 渲染器选项（样式令牌覆盖 / Tab 裁剪）
 */
export function buildTripArtifacts(data: TripData, options: RenderOptions = {}): TripRenderArtifacts {
  // ★ 同源渲染：完整 HTML 文档由共享包生成，body 内容与导出文件逐字相同。
  const documentHtml = renderTripHtml(data, options);
  let fragment = extractBodyContent(documentHtml);

  const tokensCss = extractStyleBlock(fragment, 'trip-tokens') ?? '';
  const rendererCss = extractStyleBlock(fragment, 'trip-css') ?? '';

  // 渲染器 CSS 改为注入 `<head>` 并加作用域，避免污染 App 外壳。
  fragment = removeStyleBlock(fragment, 'trip-css');

  /*
   * 【为什么不再补「宿主布局修正」】
   * 渲染器现在自带 `layout: 'embedded'`：`#app` 填满父容器、地图退成圆角卡片、
   * ≤900px 走单列。宿主若再追加 `#side{height:100%}` 之类的覆盖，
   * 会把渲染器的窄屏规则（`height:auto`）顶掉 —— 这正是上一版
   * 「App 里出现两层滚动条」的根因。宿主只负责给容器定高。
   */
  const scopedCss = scopeCss(rendererCss, TRIP_SCOPE);

  return { fragment, scopedCss, tokensCss };
}

/**
 * 激活渲染器运行时脚本。
 *
 * 渲染器产物内联了一段运行时脚本，负责「日期 / 方式筛选」「Tab 激活态」
 * 「侧栏折叠」以及「把地图数据交给前端 MapView」。
 * React 通过 `innerHTML` 挂载时浏览器**不会执行** `<script>`，
 * 因此这里显式把同一段脚本执行一次 —— 执行的是共享包生成的**同一份代码**。
 *
 * @param host 已挂载渲染产物的宿主元素
 */
export function activateTripRuntime(host: HTMLElement): void {
  const inline = host.querySelector('script#trip-renderer');
  if (!inline) return;
  const code = inline.textContent ?? '';
  if (!code.trim()) return;
  const executable = document.createElement('script');
  executable.textContent = code;
  document.body.appendChild(executable);
  executable.remove();
}

/**
 * 把 `document.body` 的 class 变化镜像到宿主元素。
 *
 * 渲染器用 `body.collapsed` 表示侧栏折叠态；由于渲染器 CSS 已被加作用域，
 * 需要把该状态同步到宿主元素（`.trip-render-host.collapsed`）。
 *
 * @param host 宿主元素
 * @returns 清理函数
 */
export function mirrorBodyClass(host: HTMLElement): () => void {
  const sync = (): void => {
    host.classList.toggle('collapsed', document.body.classList.contains('collapsed'));
  };
  sync();
  const observer = new MutationObserver(sync);
  observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
}

/**
 * 触发渲染器内部的筛选（等价于用户点击日期 / 方式 chip）。
 *
 * @param host 宿主元素
 * @param filter 筛选条件
 */
export function applyRendererFilter(
  host: HTMLElement,
  filter: { day_no?: number; mode?: string },
): void {
  if (filter.day_no !== undefined) {
    host.querySelector<HTMLElement>(`#daybar button[data-day="${filter.day_no}"]`)?.click();
  }
  if (filter.mode !== undefined) {
    host.querySelector<HTMLElement>(`#typebar button[data-mode="${filter.mode}"]`)?.click();
  }
}
