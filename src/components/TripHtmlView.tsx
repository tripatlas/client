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
import type { MapPayload, RenderOptions } from '@tripatlas/shared/renderer';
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

/** 渲染器 `trip:filter` 事件的 detail（day_no / mode 都可能缺省）。 */
export interface TripFilterDetail {
  day_no?: number;
  mode?: string;
}

/** 是否带有效筛选条件：day_no 为正数，或 mode 非空。 */
export function hasTripFilter(filter: TripFilterDetail | undefined | null): boolean {
  return (
    (typeof filter?.day_no === 'number' && filter.day_no > 0) ||
    (typeof filter?.mode === 'string' && filter.mode !== '')
  );
}

/**
 * 按日期 / 方式筛选交通段 —— 与 Web 端 `TripSurface` 保持同一套规则。
 *
 * - `day_no` 有效：只保留该天的段；
 * - `mode` 有效：只保留该方式的段；
 * - 两者都无效：返回全部段。
 */
export function segmentsForFilter(
  payload: MapPayload,
  filter: TripFilterDetail | undefined | null,
): MapPayload['segments'] {
  const byDay = typeof filter?.day_no === 'number' && filter.day_no > 0;
  const byMode = typeof filter?.mode === 'string' && filter.mode !== '';
  if (!byDay && !byMode) return payload.segments;
  return payload.segments.filter(
    (segment) =>
      (!byDay || segment.day_no === filter.day_no) && (!byMode || segment.mode === filter.mode),
  );
}

/** 构造筛选后的地图载荷：地点随日期 / 方式一起收敛。 */
export function filterMapPayload(
  payload: MapPayload,
  filter: TripFilterDetail | undefined | null,
  trip?: TripData,
): MapPayload {
  if (!hasTripFilter(filter)) return payload;
  const segments = segmentsForFilter(payload, filter);
  const keys = new Set<string>();
  for (const segment of segments) {
    keys.add(segment.from_key);
    keys.add(segment.to_key);
  }
  // 日期筛选时，当天「去过但不在交通段端点」的点也要留在图上。
  const dayNo = filter?.day_no;
  if (typeof dayNo === 'number' && trip) {
    const day = trip.days.find((item) => item.day_no === dayNo);
    for (const key of day?.place_keys ?? []) keys.add(key);
  }
  return {
    ...payload,
    segments,
    places: payload.places.filter((place) => keys.has(place.key)),
  };
}

/** 校验解析结果是否为 MapPayload。 */
function isMapPayload(value: unknown): value is MapPayload {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<MapPayload>;
  return Array.isArray(candidate.places) && Array.isArray(candidate.segments);
}

/** 解析 `#trip-map-data` 脚本文本。 */
function parseMapPayload(text: string | null | undefined): MapPayload | null {
  if (!text) return null;
  try {
    const value: unknown = JSON.parse(text);
    return isMapPayload(value) ? value : null;
  } catch {
    return null;
  }
}

/** 行程渲染视图。 */
export function TripHtmlView({ data, options, active = true, filter }: TripHtmlViewProps): JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null);
  /** 最近一次解析到的地图载荷，供 `trip:filter` 事件筛选后重新挂载。 */
  const payloadRef = useRef<MapPayload | null>(null);

  const artifacts = useMemo(() => buildTripArtifacts(data, options), [data, options]);

  useEffect(() => {
    injectScopedCss(artifacts.scopedCss);
  }, [artifacts.scopedCss]);

  // 激活运行时脚本 + 镜像 body class + 填充地图内容。
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    if (active) activateTripRuntime(host);

    const mapContainer = host.querySelector<HTMLElement>('#map');
    const mapScript = host.querySelector('script#trip-map-data');
    const mapPayload = parseMapPayload(mapScript?.textContent);
    payloadRef.current = mapPayload;
    if (mapContainer && mapPayload) {
      void mountMap(mapContainer, mapPayload);
    }

    // 渲染器运行时会派发 `trip:map-data` 事件（共享包的既定契约），
    // 这里做一次兜底订阅，保证地图容器一定被填充。
    const handleMapData = (event: Event): void => {
      const detail = (event as CustomEvent<unknown>).detail;
      const container = host.querySelector<HTMLElement>('#map');
      if (!container || !isMapPayload(detail)) return;
      payloadRef.current = detail;
      void mountMap(container, detail);
    };
    document.addEventListener('trip:map-data', handleMapData);

    // 日期/方式 chip 点击 → 用筛选后的载荷重新挂载地图（地图本身无状态）。
    const handleFilter = (event: Event): void => {
      const payload = payloadRef.current;
      const container = host.querySelector<HTMLElement>('#map');
      if (!payload || !container) return;
      const detail = (event as CustomEvent<TripFilterDetail>).detail ?? {};
      container.innerHTML = ''; // 清掉旧地图/清单残留，再挂载筛选结果
      void mountMap(container, filterMapPayload(payload, detail, data));
    };
    document.addEventListener('trip:filter', handleFilter);

    return () => {
      document.removeEventListener('trip:filter', handleFilter);
      document.removeEventListener('trip:map-data', handleMapData);
      mirrorBodyClass(host)();
    };
  }, [artifacts, active, data]);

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
