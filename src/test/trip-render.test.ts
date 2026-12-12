/**
 * 渲染桥测试（宿主层）。
 * ---------------------------------------------------------------
 * 验证「同源渲染」在客户端没有被破坏：
 * - 挂载片段是共享包 `renderTripHtml` 产物的**逐字子串**；
 * - CSS 作用域隔离生效（渲染器样式不会污染 App 外壳）；
 * - 移动端断点（≤900px 竖向堆叠）保留在产物里。
 */
import { describe, expect, it } from 'vitest';

import { renderTripFragment, renderTripHtml } from '@tripatlas/shared/renderer';

import { buildTripArtifacts, extractBodyContent, TRIP_SCOPE } from '../lib/tripRender';
import { scopeCss } from '../lib/cssScope';
import { buildSeedTrip } from './fixtures/seed';

/** 渲染器 CSS 块（与共享包产物的结构一致）。 */
const CSS_BLOCK = /<style[^>]*id="trip-css"[^>]*>[\s\S]*?<\/style>/g;

describe('渲染桥', () => {
  const trip = buildSeedTrip();
  const artifacts = buildTripArtifacts(trip);
  const documentHtml = renderTripHtml(trip);
  const sharedFragment = renderTripFragment(trip);

  it('挂载片段是共享包片段逐字去掉 CSS 块后的结果（同一份实现）', () => {
    expect(artifacts.fragment.trim()).toBe(sharedFragment.replace(CSS_BLOCK, '').trim());
  });

  it('片段中不含渲染器 CSS 块（已移到 head 注入）', () => {
    expect(artifacts.fragment).not.toContain('<style id="trip-css">');
    expect(artifacts.scopedCss.length).toBeGreaterThan(0);
  });

  it('令牌块保留为全局样式（App 外壳与渲染器共用一套配色）', () => {
    expect(artifacts.tokensCss).toContain('--accent:#0f766e');
    expect(artifacts.tokensCss).toContain('--bg:#f1f5f9');
  });

  it('渲染器 CSS 已被加上作用域，不会污染外壳', () => {
    expect(artifacts.scopedCss).toContain(`${TRIP_SCOPE} #side`);
    expect(artifacts.scopedCss).not.toMatch(/(^|\})\s*html\s*,\s*body\s*\{/);
  });

  it('移动端 ≤900px 竖向堆叠规则保留', () => {
    expect(artifacts.scopedCss).toContain('@media (max-width:900px)');
  });

  it('作用域改写不影响 html/body 的替换语义', () => {
    const scoped = scopeCss('html,body{margin:0}h1{font-size:16px}', '.host');
    expect(scoped).toContain('.host{margin:0}');
    expect(scoped).toContain('.host h1{font-size:16px}');
  });

  it('extractBodyContent 能取出 body 内容', () => {
    const body = extractBodyContent(documentHtml);
    expect(body.trim().startsWith('<!--TRIP-SKELETON:BEGIN-->')).toBe(true);
    expect(body.replace(CSS_BLOCK, '').trim()).toBe(artifacts.fragment.trim());
  });
});
