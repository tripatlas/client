/**
 * 客户端：日期 / 方式筛选 → 地图重新挂载的联动测试。
 * ---------------------------------------------------------------
 * - 纯函数：与 Web 端同一套筛段规则，地点随段收敛；
 * - 集成：点击 chip 派发的 `trip:filter` 必须让 #map 重新挂载筛选结果。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import type { MapPayload } from '@tripatlas/shared/renderer';

import {
  filterMapPayload,
  hasTripFilter,
  segmentsForFilter,
  TripHtmlView,
} from '../components/TripHtmlView';
import { buildSeedTrip } from './fixtures/seed';

beforeEach(() => {
  // 固定走降级清单（无高德 Key），断言稳定。
  vi.stubEnv('VITE_AMAP_KEY', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

/** 最小地图载荷：4 段、2 天、3 种方式。 */
function makePayload(): MapPayload {
  return {
    coordinate_system: 'GCJ-02',
    places: [
      { key: 'a', name: 'A', type: 'city', lat: 1, lng: 2 },
      { key: 'b', name: 'B', type: 'air', lat: 3, lng: 4 },
      { key: 'c', name: 'C', type: 'spot', lat: 5, lng: 6 },
      { key: 'd', name: 'D', type: 'spot', lat: 7, lng: 8 },
      { key: 'e', name: 'E', type: 'spot', lat: 9, lng: 10 },
    ],
    segments: [
      { id: 's1', day_no: 1, mode: 'air', from_key: 'a', to_key: 'b', from: {}, to: {} },
      { id: 's2', day_no: 2, mode: 'air', from_key: 'c', to_key: 'd', from: {}, to: {} },
      { id: 's3', day_no: 1, mode: 'within', from_key: 'b', to_key: 'e', from: {}, to: {} },
      { id: 's4', day_no: 2, mode: 'road', from_key: 'd', to_key: 'e', from: {}, to: {} },
    ],
    mode_colors: { air: '#f00', road: '#0f0', city: '#00f', walk: '#ff0', within: '#0ff' },
  };
}

describe('segmentsForFilter / filterMapPayload（Client）', () => {
  const payload = makePayload();

  it('仅选方式：只留该方式的段，地点随之收敛', () => {
    expect(segmentsForFilter(payload, { mode: 'air' }).map((s) => s.id)).toEqual(['s1', 's2']);
    const filtered = filterMapPayload(payload, { mode: 'air' });
    expect(filtered.places.map((p) => p.key)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('仅选日期 / 日期+方式', () => {
    expect(segmentsForFilter(payload, { day_no: 1 }).map((s) => s.id)).toEqual(['s1', 's3']);
    expect(segmentsForFilter(payload, { day_no: 2, mode: 'road' }).map((s) => s.id)).toEqual(['s4']);
  });

  it('都为空：保留全部段与地点，hasTripFilter 为 false', () => {
    expect(hasTripFilter({})).toBe(false);
    expect(filterMapPayload(payload, {})).toBe(payload);
    expect(hasTripFilter({ mode: 'air', day_no: 2 })).toBe(true);
  });
});

describe('TripHtmlView 的 trip:filter 消费者', () => {
  it('收到方式筛选后，地图容器只剩该方式的交通段', async () => {
    const trip = buildSeedTrip();
    const { container } = render(<TripHtmlView data={trip} />);
    const map = container.querySelector<HTMLElement>('#map');
    expect(map).not.toBeNull();

    // 初始挂载：降级清单包含各种方式。
    await waitFor(() => {
      expect(map!.querySelectorAll('.trip-map-placeholder__row').length).toBeGreaterThan(2);
    });
    expect(map!.textContent).toContain('市内');

    await act(async () => {
      document.dispatchEvent(new CustomEvent('trip:filter', { detail: { mode: 'air' } }));
    });

    const rows = map!.querySelectorAll('.trip-map-placeholder__row');
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.textContent).toContain('飞机');
    }
    expect(map!.textContent).not.toContain('市内');
  });

  it('收到空筛选后，地图恢复完整清单', async () => {
    const trip = buildSeedTrip();
    const { container } = render(<TripHtmlView data={trip} />);
    const map = container.querySelector<HTMLElement>('#map');

    await waitFor(() => {
      expect(map!.querySelector('.trip-map-placeholder__row')).not.toBeNull();
    });
    await act(async () => {
      document.dispatchEvent(new CustomEvent('trip:filter', { detail: { mode: 'air' } }));
    });
    await act(async () => {
      document.dispatchEvent(new CustomEvent('trip:filter', { detail: {} }));
    });

    await waitFor(() => {
      expect(map!.textContent).toContain('市内');
    });
  });
});
