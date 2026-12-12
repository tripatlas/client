/**
 * 地图区域（宿主侧实现）。
 * ---------------------------------------------------------------
 * 共享包的渲染器**只输出容器占位 + 序列化数据**，不含任何地图 SDK 逻辑
 * （共享包的渲染器只输出容器与序列化数据，地图由前端注入）。本模块负责把数据变成可见内容：
 *
 * - 配置了 `VITE_AMAP_KEY` → 注入高德地图 JS API，画地点标记与交通段线；
 * - 未配置（或 SDK 加载失败）→ 降级为**静态路线清单**（地点 + 交通段），
 *   不请求任何外部服务。
 *
 * 注意：本模块**不计算**路线与配色 —— 线段坐标与配色都来自共享包的
 * `buildMapPayload`（`MapPayload`）。
 */
import type { MapPayload } from '@tripatlas/shared/renderer';

import { getAmapKey } from '../config/env';
import { escapeHtml } from '../lib/format';

/** 交通方式的中文名（与共享包的枚举标签一致，避免另建映射）。 */
const MODE_LABELS: Readonly<Record<string, string>> = {
  air: '飞机',
  road: '公路',
  city: '城际',
  walk: '步行',
  within: '市内',
};

/** 高德地图 JS API 的最小形状（只声明本模块用到的部分）。 */
interface AMapNamespace {
  Map: new (container: HTMLElement, options: Record<string, unknown>) => AMapInstance;
  Marker: new (options: Record<string, unknown>) => AMapOverlay;
  Polyline: new (options: Record<string, unknown>) => AMapOverlay;
}

interface AMapInstance {
  add(overlay: AMapOverlay | AMapOverlay[]): void;
  setFitView(overlays?: AMapOverlay[]): void;
  destroy(): void;
}

interface AMapOverlay {
  getPosition?: () => unknown;
}

/** 全局 AMap 命名空间。 */
declare global {
  interface Window {
    AMap?: AMapNamespace;
  }
}

/**
 * 构建地图占位区域的 HTML（降级清单）。
 *
 * @param payload 地图序列化数据
 * @returns HTML 片段
 */
export function buildMapPlaceholderHtml(payload: MapPayload): string {
  const placeNames = new Map(payload.places.map((place) => [place.key, place.name]));
  const rows = payload.segments
    .slice(0, 40)
    .map((segment) => {
      const from = placeNames.get(segment.from_key) ?? segment.from_key;
      const to = placeNames.get(segment.to_key) ?? segment.to_key;
      const mode = MODE_LABELS[segment.mode] ?? segment.mode;
      return [
        '<div class="trip-map-placeholder__row">',
        `<span>第 ${segment.day_no} 天 · ${escapeHtml(mode)}</span>`,
        `<span class="app-truncate">${escapeHtml(from)} → ${escapeHtml(to)}</span>`,
        '</div>',
      ].join('');
    })
    .join('');

  return [
    '<div class="trip-map-placeholder">',
    '<div class="app-muted" style="margin-bottom:6px">地图区域（未配置地图 Key，显示路线清单）</div>',
    rows || '<div class="app-muted">暂无交通段</div>',
    '</div>',
  ].join('');
}

/** 高德地图脚本是否已注入过。 */
let amapScriptPromise: Promise<AMapNamespace | null> | null = null;

/**
 * 注入高德地图 JS API（同一页面只注入一次）。
 *
 * @param apiKey 高德地图 Key
 * @returns AMap 命名空间（失败时为 null）
 */
export function loadAmapScript(apiKey: string): Promise<AMapNamespace | null> {
  if (typeof document === 'undefined' || apiKey === '') return Promise.resolve(null);
  if (window.AMap) return Promise.resolve(window.AMap);
  if (amapScriptPromise) return amapScriptPromise;

  amapScriptPromise = new Promise<AMapNamespace | null>((resolve) => {
    const script = document.createElement('script');
    script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(apiKey)}`;
    script.async = true;
    script.onload = () => resolve(window.AMap ?? null);
    script.onerror = () => resolve(null);
    document.head.appendChild(script);
  });

  return amapScriptPromise;
}

/**
 * 用高德地图渲染地点与交通段。
 *
 * @param container 地图容器（渲染器产出的 `#map`）
 * @param payload 地图序列化数据
 */
export async function renderAmap(container: HTMLElement, payload: MapPayload): Promise<boolean> {
  const apiKey = getAmapKey();
  if (!apiKey) return false;

  const amap = await loadAmapScript(apiKey);
  if (!amap) return false;

  try {
    const center = payload.places.find((place) => place.lat !== undefined && place.lng !== undefined);
    const map = new amap.Map(container, {
      zoom: 10,
      center: center ? [center.lng as number, center.lat as number] : undefined,
      viewMode: '2D',
    });

    const markers = payload.places
      .filter((place) => place.lat !== undefined && place.lng !== undefined)
      .map((place) =>
        new amap.Marker({
          position: [place.lng as number, place.lat as number],
          title: place.name,
        }),
      );

    const lines = payload.segments
      .filter((segment) => segment.from.lat !== undefined && segment.from.lng !== undefined)
      .map((segment) =>
        new amap.Polyline({
          path: [
            [segment.from.lng as number, segment.from.lat as number],
            [segment.to.lng as number, segment.to.lat as number],
          ],
          strokeColor: payload.mode_colors[segment.mode],
          strokeWeight: 4,
          strokeOpacity: 0.85,
        }),
      );

    map.add([...markers, ...lines]);
    if (markers.length > 0) map.setFitView(markers);
    return true;
  } catch {
    return false;
  }
}

/**
 * 把地图内容挂到容器里：有 Key 走高德地图，没有就显示路线清单。
 *
 * @param container 地图容器
 * @param payload 地图序列化数据
 */
export async function mountMap(container: HTMLElement, payload: MapPayload): Promise<void> {
  const rendered = await renderAmap(container, payload);
  if (!rendered) {
    container.innerHTML = buildMapPlaceholderHtml(payload);
  }
}
