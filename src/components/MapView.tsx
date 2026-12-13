/**
 * 地图区域（宿主侧实现）。
 * ---------------------------------------------------------------
 * 共享包的渲染器**只输出容器占位 + 序列化数据**，不含任何地图 SDK 逻辑；
 * 本模块负责把数据变成可见内容：
 *
 * - 配置了 `VITE_AMAP_KEY` → 注入高德地图 JS API，画地点标记与交通段线；
 * - 未配置（或 SDK 加载失败）→ 降级为**静态路线清单**（地点 + 交通段），
 *   不请求任何外部服务。
 *
 * 注意：本模块**不计算**路线与配色 —— 线段坐标与配色都来自共享包的
 * `buildMapPayload`（`MapPayload`）。
 */
import type { MapPayload } from '@tripatlas/shared/renderer';
import { amapTileUrl, planTiles, worldXY } from '@tripatlas/shared/renderer';

import { getAmapKey } from '../config/env';
import { escapeHtml } from '../lib/format';

/** 瓦片边长（高德公开瓦片固定 256）。 */
const TILE = 256;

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

/**
 * 无 Key 时的真底图：高德公开栅格瓦片 + SVG 覆盖层。
 *
 * 与 Web / 导出 HTML 使用同一套 `planTiles/worldXY/amapTileUrl`（共享包唯一实现），
 * 因此不会出现「App 算一套、导出算另一套」。瓦片被墙/离线时只是底图空白，
 * 点位与连线仍在，不白屏、不报错。
 *
 * @param payload 地图序列化数据
 * @returns HTML 片段
 */
export function buildTileMapHtml(payload: MapPayload): string {
  const located = payload.places.filter(
    (place) => place.lat !== undefined && place.lng !== undefined,
  );
  if (located.length === 0) return buildMapPlaceholderHtml(payload);

  const box = planTiles(
    located.map((place) => place.lng as number),
    located.map((place) => place.lat as number),
  );
  const toXY = (lng: number, lat: number): { x: number; y: number } => {
    const point = worldXY(lng, lat, box.z);
    return { x: point.x - box.ox, y: point.y - box.oy };
  };

  const points = located.map((place) => ({
    key: place.key,
    name: place.name,
    type: place.type,
    ...toXY(place.lng as number, place.lat as number),
  }));
  const byKey = new Map(located.map((place) => [place.key, place]));
  const lines = payload.segments
    .filter(
      (segment) =>
        segment.from.lat !== undefined &&
        segment.from.lng !== undefined &&
        segment.to.lat !== undefined &&
        segment.to.lng !== undefined,
    )
    .map((segment) => {
      const from = byKey.get(segment.from_key);
      const to = byKey.get(segment.to_key);
      if (!from || !to) return '';
      const a = toXY(from.lng as number, from.lat as number);
      const b = toXY(to.lng as number, to.lat as number);
      return (
        `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" ` +
        `stroke="${payload.mode_colors[segment.mode] ?? '#64748b'}" ` +
        `stroke-width="3" stroke-linecap="round" opacity=".85"/>`
      );
    })
    .join('');

  const tiles: string[] = [];
  for (let row = 0; row < box.rows; row += 1) {
    for (let col = 0; col < box.cols; col += 1) {
      tiles.push(
        `<image x="${col * TILE}" y="${row * TILE}" width="${TILE}" height="${TILE}" ` +
          `href="${amapTileUrl(box.ox / TILE + col, box.oy / TILE + row, box.z)}" ` +
          `referrerpolicy="no-referrer" preserveAspectRatio="none"/>`,
      );
    }
  }

  const dots = points
    .map(
      (point) =>
        `<g><title>${escapeHtml(point.name)}</title>` +
        `<circle cx="${point.x}" cy="${point.y}" r="5" fill="#0f766e" stroke="#fff" stroke-width="2"/>` +
        `<text x="${point.x + 8}" y="${point.y + 4}" class="mpsvg__lb">${escapeHtml(point.name)}</text></g>`,
    )
    .join('');

  return (
    `<div class="mpsvg"><div class="mpsvg__head">` +
    `<span>行程地图 · ${points.length} 个地点 · GCJ-02</span></div>` +
    `<div class="mpsvg__stage"><svg class="mpsvg__canvas" viewBox="0 0 ${box.w} ${box.h}" ` +
    `preserveAspectRatio="xMidYMid meet" role="img" aria-label="行程地图">` +
    `<rect width="${box.w}" height="${box.h}" fill="#eef2f5"/>` +
    tiles.join('') +
    lines +
    dots +
    `</svg></div>` +
    `<div class="mpsvg__foot">底图：高德公开瓦片（不含任何密钥）· 离线时只显示点位与连线</div>` +
    `</div>`
  );
}

/** 高德地图脚本是否已注入过。 */
let amapScriptPromise: Promise<AMapNamespace | null> | null = null;

/** 容器 → 已挂载的实例：筛选会重挂地图，旧实例必须先销毁，避免叠加/泄漏。 */
const mountedMaps = new WeakMap<HTMLElement, AMapInstance>();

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
    try {
      mountedMaps.get(container)?.destroy();
    } catch {
      // 旧实例已被容器清空带走时 destroy 可能抛；不影响新实例。
    }
    mountedMaps.delete(container);
    const center = payload.places.find((place) => place.lat !== undefined && place.lng !== undefined);
    const map = new amap.Map(container, {
      zoom: 10,
      center: center ? [center.lng as number, center.lat as number] : undefined,
      viewMode: '2D',
    });
    mountedMaps.set(container, map);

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
    container.innerHTML = buildTileMapHtml(payload);
  }
}
