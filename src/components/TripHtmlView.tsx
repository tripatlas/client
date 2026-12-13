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
  /** 费用页的「类型」筛选。 */
  category?: string;
  /** 费用页的「日期」筛选（与类型取交集）。 */
  cost_day_no?: number;
}

/** 是否带有效筛选条件：day_no 为正数，或 mode / category / cost_day_no 非空。 */
export function hasTripFilter(filter: TripFilterDetail | undefined | null): boolean {
  return (
    (typeof filter?.day_no === 'number' && filter.day_no > 0) ||
    (typeof filter?.mode === 'string' && filter.mode !== '') ||
    (typeof filter?.category === 'string' && filter.category !== '') ||
    (typeof filter?.cost_day_no === 'number' && filter.cost_day_no > 0)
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

/** 构造筛选后的地图载荷：地点随日期 / 方式 / 费用类型一起收敛。 */
export function filterMapPayload(
  payload: MapPayload,
  filter: TripFilterDetail | undefined | null,
  trip?: TripData,
): MapPayload {
  if (!hasTripFilter(filter)) return payload;
  // 费用筛选（类型 ∩ 日期）没有坐标：先算出交集涉及的日期，交通段与落点都按它收敛。
  const category = filter?.category;
  const costDay =
    typeof filter?.cost_day_no === 'number' && filter.cost_day_no > 0 ? filter.cost_day_no : 0;
  const categoryDays = new Set<number>();
  if (typeof category === 'string' && category !== '' && trip) {
    for (const item of trip.budget_items) {
      if (item.category === category) categoryDays.add(item.day_no);
    }
  }
  if (costDay > 0) {
    // 费用日期与费用类型取交集：类型里没有这一天 → 交集为空。
    if (category && !categoryDays.has(costDay)) {
      categoryDays.clear();
    } else {
      categoryDays.clear();
      categoryDays.add(costDay);
    }
  }
  const costConstrained = Boolean(category) || costDay > 0;
  const segments = segmentsForFilter(payload, filter).filter(
    (segment) => !costConstrained || categoryDays.has(segment.day_no),
  );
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
  if (costConstrained && trip) {
    for (const day of trip.days) {
      if (!categoryDays.has(day.day_no)) continue;
      for (const key of day.place_keys) keys.add(key);
    }
  }
  return {
    ...payload,
    segments,
    places: payload.places.filter((place) => keys.has(place.key)),
  };
}

/** 单点聚焦：只保留该地点与和它直接相连的段。 */
export function focusMapPayload(payload: MapPayload, spotKey: string): MapPayload {
  if (!spotKey) return payload;
  const keys = new Set<string>([spotKey]);
  const segments = payload.segments.filter((segment) => {
    if (segment.from_key !== spotKey && segment.to_key !== spotKey) return false;
    keys.add(segment.from_key);
    keys.add(segment.to_key);
    return true;
  });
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
  /** 最近一次解析到的地图载荷，供 `trip:filter` / `trip:focus` 事件重新挂载。 */
  const payloadRef = useRef<MapPayload | null>(null);
  /** 最近一次筛选条件（看点清除时恢复到它）。 */
  const filterRef = useRef<TripFilterDetail>({});

  const artifacts = useMemo(() => buildTripArtifacts(data, options), [data, options]);

  useEffect(() => {
    injectScopedCss(artifacts.scopedCss);
  }, [artifacts.scopedCss]);

  // 激活运行时脚本 + 镜像 body class + 填充地图内容。
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    if (active) activateTripRuntime(host);

    const mountPayload = (payload: MapPayload): void => {
      const container = host.querySelector<HTMLElement>('#map');
      if (!container) return;
      container.innerHTML = '';
      void mountMap(container, payload);
    };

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

    // 日期/方式/费用类型 chip 点击 → 用筛选后的载荷重新挂载地图（地图本身无状态）。
    const handleFilter = (event: Event): void => {
      const payload = payloadRef.current;
      if (!payload) return;
      const detail = (event as CustomEvent<TripFilterDetail>).detail ?? {};
      filterRef.current = detail;
      mountPayload(filterMapPayload(payload, detail, data));
    };
    // 点「看点」→ 聚焦单个地点；再点一次同一个（place_key 为空）→ 回到筛选视野。
    const handleFocus = (event: Event): void => {
      const payload = payloadRef.current;
      if (!payload) return;
      const detail = (event as CustomEvent<{ place_key?: string }>).detail;
      const spotKey = typeof detail?.place_key === 'string' ? detail.place_key : '';
      const base = filterMapPayload(payload, filterRef.current, data);
      mountPayload(spotKey ? focusMapPayload(base, spotKey) : base);
    };
    // 点「当日交通」→ 地图只留该段两端（与 Web 端、导出 HTML 同一口径）。
    const handleSegment = (event: Event): void => {
      const payload = payloadRef.current;
      if (!payload) return;
      const detail = (event as CustomEvent<{ from_key?: string; to_key?: string }>).detail ?? {};
      const keys = [detail.from_key, detail.to_key].filter(
        (key): key is string => typeof key === 'string' && key !== '',
      );
      if (keys.length === 0) {
        mountPayload(filterMapPayload(payload, filterRef.current, data));
        return;
      }
      const base = filterMapPayload(payload, filterRef.current, data);
      const wanted = new Set(keys);
      mountPayload({
        ...base,
        segments: base.segments.filter(
          (segment) => wanted.has(segment.from_key) || wanted.has(segment.to_key),
        ),
        places: base.places.filter((place) => wanted.has(place.key)),
      });
    };
    document.addEventListener('trip:filter', handleFilter);
    document.addEventListener('trip:focus', handleFocus);
    document.addEventListener('trip:focus-segment', handleSegment);

    return () => {
      document.removeEventListener('trip:filter', handleFilter);
      document.removeEventListener('trip:focus', handleFocus);
      document.removeEventListener('trip:focus-segment', handleSegment);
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
