/**
 * 客户端：日期 / 方式 / 费用类型筛选 → 地图重新挂载的联动测试。
 * ---------------------------------------------------------------
 * - 纯函数：与 Web 端同一套筛段规则，地点随段收敛；
 * - 集成：点击 chip 派发的 `trip:filter` 必须让 #map 重新挂载筛选结果；
 * - 看点：`trip:focus` 把地图收敛到单个地点。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { buildMapPayload, type MapPayload } from '@tripatlas/shared/renderer';

import {
  filterMapPayload,
  focusMapPayload,
  hasTripFilter,
  segmentsForFilter,
  TripHtmlView,
} from '../components/TripHtmlView';
import { buildSeedTrip } from './fixtures/seed';

beforeEach(() => {
  // 固定走公开瓦片降级图（无高德 Key），断言稳定。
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
    expect(hasTripFilter({ category: '机票' })).toBe(true);
  });

  it('费用类型：收敛到预算里含该类型的那些天', () => {
    const trip = buildSeedTrip();
    const category = trip.budget_items[0]!.category;
    const days = new Set(
      trip.budget_items.filter((item) => item.category === category).map((item) => item.day_no),
    );
    const expected = new Set<string>([
      ...trip.days.filter((day) => days.has(day.day_no)).flatMap((day) => day.place_keys),
    ]);
    const full = buildMapPayload(trip);
    const filtered = filterMapPayload(full, { category }, trip);
    const expectedInPayload = [...expected].filter((key) =>
      full.places.some((place) => place.key === key),
    );
    expect(expectedInPayload.length).toBeGreaterThan(0);
    for (const key of expectedInPayload) {
      expect(filtered.places.some((place) => place.key === key)).toBe(true);
    }
    expect(filtered.places.length).toBeLessThan(full.places.length);
  });

  it('看点聚焦：只留该地点与直接相连的段', () => {
    const focused = focusMapPayload(payload, 'b');
    expect(focused.segments.map((segment) => segment.id)).toEqual(['s1', 's3']);
    expect(focused.places.map((place) => place.key).sort()).toEqual(['a', 'b', 'e']);
  });
});

describe('TripHtmlView 的 trip:filter 消费者', () => {
  it('收到方式筛选后，地图只剩该方式的交通段', async () => {
    const trip = buildSeedTrip();
    const { container } = render(<TripHtmlView data={trip} />);
    const map = container.querySelector<HTMLElement>('#map');
    expect(map).not.toBeNull();

    // 无 Key 时也给真底图（公开瓦片）+ SVG 覆盖层，不是「死的」静态清单。
    await waitFor(() => {
      expect(map!.querySelector('.mpsvg')).not.toBeNull();
      expect(map!.querySelectorAll('.mpsvg__canvas line').length).toBeGreaterThan(2);
    });
    const before = map!.querySelectorAll('.mpsvg__canvas line').length;

    await act(async () => {
      document.dispatchEvent(new CustomEvent('trip:filter', { detail: { mode: 'air' } }));
    });

    await waitFor(() => {
      expect(map!.querySelectorAll('.mpsvg__canvas line').length).toBeLessThan(before);
    });
    expect(map!.querySelectorAll('.mpsvg__canvas line').length).toBeGreaterThan(0);
  });

  it('收到空筛选后，地图恢复完整线段', async () => {
    const trip = buildSeedTrip();
    const { container } = render(<TripHtmlView data={trip} />);
    const map = container.querySelector<HTMLElement>('#map');

    await waitFor(() => {
      expect(map!.querySelectorAll('.mpsvg__canvas line').length).toBeGreaterThan(2);
    });
    const before = map!.querySelectorAll('.mpsvg__canvas line').length;
    await act(async () => {
      document.dispatchEvent(new CustomEvent('trip:filter', { detail: { mode: 'air' } }));
    });
    await act(async () => {
      document.dispatchEvent(new CustomEvent('trip:filter', { detail: {} }));
    });

    await waitFor(() => {
      expect(map!.querySelectorAll('.mpsvg__canvas line').length).toBe(before);
    });
  });

  it('点击日期 / 方式 / 费用类型 chip，下方面板与地图一起变', async () => {
    const trip = buildSeedTrip();
    const { container } = render(<TripHtmlView data={trip} />);
    const host = container.querySelector<HTMLElement>('.trip-render-host')!;
    const map = container.querySelector<HTMLElement>('#map')!;
    await waitFor(() => {
      expect(host.querySelectorAll('.daycard').length).toBe(trip.days.length);
      expect(map.querySelectorAll('.mpsvg__canvas line').length).toBeGreaterThan(2);
    });
    const allLines = map.querySelectorAll('.mpsvg__canvas line').length;

    fireEvent.click(host.querySelector<HTMLElement>('#daybar button[data-day="2"]')!);
    await waitFor(() => {
      const days = [...host.querySelectorAll<HTMLElement>('.daycard')].map((card) =>
        Number(card.getAttribute('data-d')),
      );
      expect(days).toEqual([2]);
      expect(map.querySelectorAll('.mpsvg__canvas line').length).toBeLessThan(allLines);
    });

    fireEvent.click(host.querySelector<HTMLElement>('#daybar button[data-day="0"]')!);
    fireEvent.click(
      host.querySelector<HTMLElement>('#costtypebar button[data-ctype]:not([data-ctype=""])')!,
    );
    await waitFor(() => {
      const rows = host.querySelectorAll('#costdetail tr:not(.daygrp):not(.sum)').length;
      expect(rows).toBeGreaterThan(0);
      expect(rows).toBeLessThan(trip.budget_items.length);
    });
  });

  it('点击看点 chip，地图收敛到该地点', async () => {
    const trip = buildSeedTrip();
    const { container } = render(<TripHtmlView data={trip} />);
    const host = container.querySelector<HTMLElement>('.trip-render-host')!;
    const map = container.querySelector<HTMLElement>('#map')!;
    await waitFor(() => {
      expect(map.querySelectorAll('.mpsvg__canvas circle').length).toBeGreaterThan(1);
    });
    const before = map.querySelectorAll('.mpsvg__canvas circle').length;
    const spot = host.querySelector<HTMLElement>('.spot[data-key]')!;
    fireEvent.click(spot);
    await waitFor(() => {
      const circles = map.querySelectorAll('.mpsvg__canvas circle').length;
      expect(circles).toBeGreaterThan(0);
      expect(circles).toBeLessThan(before);
    });
    expect(spot.classList.contains('on')).toBe(true);
  });

  it('收到看点聚焦后，地图收敛到单个地点', async () => {
    const trip = buildSeedTrip();
    const { container } = render(<TripHtmlView data={trip} />);
    const map = container.querySelector<HTMLElement>('#map');
    await waitFor(() => {
      expect(map!.querySelectorAll('.mpsvg__canvas circle').length).toBeGreaterThan(1);
    });
    const before = map!.querySelectorAll('.mpsvg__canvas circle').length;
    const key = trip.days[0]!.place_keys[0]!;

    await act(async () => {
      document.dispatchEvent(new CustomEvent('trip:focus', { detail: { place_key: key } }));
    });

    await waitFor(() => {
      const circles = map!.querySelectorAll('.mpsvg__canvas circle').length;
      expect(circles).toBeGreaterThan(0);
      expect(circles).toBeLessThan(before);
    });
  });
});
