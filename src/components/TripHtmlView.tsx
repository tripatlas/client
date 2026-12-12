/**
 * 行程渲染视图（**共享包产物的挂载点**）。
 * ---------------------------------------------------------------
 * 职责：
 * 1. 用共享包的 `renderTripHtml` 生成产物（`buildTripArtifacts`）；
 * 2. 把 body 内容挂到宿主元素（`dangerouslySetInnerHTML`）；
 * 3. 把渲染器 CSS 以作用域方式注入 `<head>`；
 * 4. 激活渲染器自带的运行时脚本（筛选 / Tab / 折叠）；
 * 5. 在 `#map` 容器里填入地图内容（高德地图或降级清单）。
 *
 * 【边界】本组件**不生成任何行程内容**；HTML 一律来自 `@tripatlas/shared`。
 */
import { useEffect, useMemo, useRef } from 'react';
import type { RenderOptions } from '@tripatlas/shared/renderer';
import type { TripData } from '@tripatlas/shared/types';

import { mountMap } from './MapView';
import {
  activateTripRuntime,
  applyRendererFilter,
  buildTripArtifacts,
  mirrorBodyClass,
  TRIP_SCOPE,
} from '../lib/tripRender';

interface TripHtmlViewProps {
  /** 行程数据（唯一真源）。 */
  data: TripData;
  /** 渲染器选项（Tab 裁剪 / 令牌覆盖）。 */
  options?: RenderOptions;
  /** 是否激活渲染器运行时脚本。 */
  active?: boolean;
  /** 渲染器内部的筛选条件（日期 / 交通方式）。 */
  filter?: { day_no?: number; mode?: string };
}

/** 渲染器 CSS 在 `<head>` 中的 style 元素 id。 */
const STYLE_ELEMENT_ID = 'tripatlas-trip-render-css';

/**
 * 把作用域 CSS 写入 `<head>`（全局单例，按 scope 复用）。
 *
 * @param css 已加作用域的 CSS
 */
function injectScopedCss(css: string): void {
  if (typeof document === 'undefined') return;
  let element = document.getElementById(STYLE_ELEMENT_ID);
  if (!element) {
    element = document.createElement('style');
    element.id = STYLE_ELEMENT_ID;
    document.head.appendChild(element);
  }
  element.textContent = css;
}

/** 行程渲染视图。 */
export function TripHtmlView({ data, options, active = true, filter }: TripHtmlViewProps): JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null);

  const artifacts = useMemo(() => buildTripArtifacts(data, options), [data, options]);

  // 注入作用域 CSS。
  useEffect(() => {
    injectScopedCss(artifacts.scopedCss);
  }, [artifacts.scopedCss]);

  // 激活运行时脚本 + 镜像 body class + 填充地图内容。
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    if (active) activateTripRuntime(host);

    const mapContainer = host.querySelector<HTMLElement>('#map');
    let mapPayload: unknown = null;
    const mapScript = host.querySelector('script#trip-map-data');
    if (mapScript?.textContent) {
      try {
        mapPayload = JSON.parse(mapScript.textContent) as unknown;
      } catch {
        mapPayload = null;
      }
    }

    if (mapContainer && mapPayload) {
      void mountMap(mapContainer, mapPayload as Parameters<typeof mountMap>[1]);
    }

    // 渲染器运行时会派发 `trip:map-data` 事件（共享包的既定契约），
    // 这里做一次兜底订阅，保证地图容器一定被填充。
    const handleMapData = (event: Event): void => {
      const detail = (event as CustomEvent<unknown>).detail;
      const container = host.querySelector<HTMLElement>('#map');
      if (!container || !detail) return;
      void mountMap(container, detail as Parameters<typeof mountMap>[1]);
    };
    document.addEventListener('trip:map-data', handleMapData);

    return () => {
      document.removeEventListener('trip:map-data', handleMapData);
      mirrorBodyClass(host)();
    };
  }, [artifacts, active]);

  // 外部筛选（日期 / 交通方式）→ 触发渲染器内置的筛选状态机。
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !filter) return;
    applyRendererFilter(host, filter);
  }, [artifacts, filter]);

  return (
    <div
      ref={hostRef}
      className={TRIP_SCOPE.replace(/^\./, '')}
      data-testid="trip-render-host"
      dangerouslySetInnerHTML={{ __html: artifacts.fragment }}
    />
  );
}
