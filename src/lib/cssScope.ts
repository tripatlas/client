/**
 * CSS 作用域隔离器（宿主布局层）。
 * ---------------------------------------------------------------
 * 【为什么需要】
 * 同源渲染器（`@tripatlas/shared/renderer`）自持一份固定 CSS，其中包含
 * `h1` / `.panel` / `.tab` / `table` 等**通用选择器**。若原样注入宿主页面，
 * 会污染 App 外壳的样式。因此把每条选择器加上宿主作用域前缀，
 * **规则内容一字不改** —— 渲染结果与导出 HTML 保持一致，
 * 同时渲染器样式不会泄漏到外壳。
 *
 * `html` / `body` 会被**替换**为作用域选择器本身（而不是被前缀），
 * 否则 `body{font-size:13px}` 会污染整个应用。
 * 渲染器的「收起侧栏」依赖 `body.collapsed`，
 * 由 `src/lib/tripRender.ts` 的 `mirrorBodyClass` 镜像到宿主元素。
 *
 * 【与平台仓的关系】本文件是**宿主布局适配**，不是共享包的副本；
 * 平台仓的 Web 端有一份等价实现（`apps/web/src/lib/cssScope.ts`），
 * 两边采用同一套契约（作用域前缀 + html/body 替换），
 * 因此同一份渲染产物在两端的视觉表现一致。
 */

/** 找到与 `open` 处 `{` 匹配的 `}` 的下标。 */
function findMatchingBrace(css: string, open: number): number {
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return css.length - 1;
}

/** 按顶层逗号切分选择器列表（忽略括号内的逗号）。 */
function splitSelectorList(prelude: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of prelude) {
    if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts;
}

/**
 * 给单条选择器加作用域。
 *
 * @param selector 原始选择器
 * @param scope 作用域选择器
 */
function scopeSelector(selector: string, scope: string): string {
  let value = selector.trim();
  if (!value) return scope;
  value = value.replace(/^(html|body)(?![a-zA-Z0-9_-])/, scope);
  if (value.startsWith(scope)) return value;
  return `${scope} ${value}`;
}

/**
 * 给一段 CSS 加上作用域。
 *
 * @param css 原始 CSS
 * @param scope 作用域选择器（如 `.trip-render-host`）
 * @returns 加作用域后的 CSS
 */
export function scopeCss(css: string, scope: string): string {
  let out = '';
  let index = 0;
  while (index < css.length) {
    const braceIndex = css.indexOf('{', index);
    if (braceIndex === -1) {
      out += css.slice(index);
      break;
    }
    const prelude = css.slice(index, braceIndex);
    const end = findMatchingBrace(css, braceIndex);
    const body = css.slice(braceIndex + 1, end);
    const trimmed = prelude.trim();

    if (trimmed.startsWith('@media') || trimmed.startsWith('@supports')) {
      out += `${prelude}{${scopeCss(body, scope)}}`;
    } else if (trimmed.startsWith('@')) {
      // @keyframes / @font-face / @page 等与选择器无关，原样保留
      out += `${prelude}{${body}}`;
    } else {
      const scoped = splitSelectorList(prelude)
        .map((part) => scopeSelector(part, scope))
        .join(',');
      out += `${scoped}{${body}}`;
    }
    index = end + 1;
  }
  return out;
}

/**
 * 宿主布局修正。
 *
 * 渲染器 CSS 为「整页应用」设计（`#app{height:100vh}`），
 * 嵌进 App 外壳后需要按宿主高度重排。
 * **这些规则只影响尺寸，不影响任何内容与配色。**
 */
export const HOST_LAYOUT_CSS = `
#app{height:100%;min-height:0}
#side{height:100%;max-height:100%}
#map{height:100%;min-height:0}
`;

/**
 * 宿主布局修正（已加作用域）。
 *
 * @param scope 作用域选择器
 */
export function hostLayoutCss(scope: string): string {
  return scopeCss(HOST_LAYOUT_CSS, scope);
}
