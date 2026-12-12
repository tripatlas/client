/**
 * 行程 Tab。
 * ---------------------------------------------------------------
 * 行程内容**完全**来自共享包的 `renderTripHtml`（`TripHtmlView` 负责挂载）。
 * 本 Tab 只做：筛选联动、导出、分享等**宿主交互**。
 */
import { useMemo, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { renderTripHtml } from '@tripatlas/shared/renderer';
import { exportContractPackage } from '@tripatlas/shared/export';

import { TripHtmlView } from '../components/TripHtmlView';
import { exportTextFile } from '../platform/file';
import type { PlanDetailContext } from './PlanDetailPage';

/** 交通方式筛选（枚举与共享包一致）。 */
const MODE_FILTERS = [
  { key: '', label: '全部方式' },
  { key: 'air', label: '飞机' },
  { key: 'road', label: '公路' },
  { key: 'city', label: '城际' },
  { key: 'walk', label: '步行' },
  { key: 'within', label: '市内' },
] as const;

/** 行程 Tab。 */
export function ItineraryTab(): JSX.Element {
  const { plan } = useOutletContext<PlanDetailContext>();
  const [message, setMessage] = useState<string | null>(null);
  const [mode, setMode] = useState<string>('');

  const filter = useMemo(() => ({ mode }), [mode]);

  const handleExportHtml = async (): Promise<void> => {
    const html = renderTripHtml(plan.itinerary);
    const result = await exportTextFile(`${plan.name || 'trip'}.html`, html);
    setMessage(
      result === 'failed'
        ? '导出失败：当前环境不支持文件下载'
        : result === 'shared'
          ? '已生成文件并唤起系统分享'
          : '已导出 HTML 文件',
    );
  };

  const handleExportContract = async (): Promise<void> => {
    const html = exportContractPackage(plan.itinerary);
    const result = await exportTextFile(`${plan.name || 'trip'}-contract.html`, html);
    setMessage(result === 'failed' ? '导出失败' : '已导出契约包');
  };

  return (
    <>
      <div className="app-card">
        <h2 className="app-card__title">{plan.itinerary.title}</h2>
        <p className="app-muted">{plan.itinerary.subtitle}</p>

        {/* 筛选：只改变渲染器内部的筛选状态机，不重算任何业务量 */}
        <div className="app-tabs" style={{ marginTop: 10 }} role="group" aria-label="交通方式筛选">
          {MODE_FILTERS.map((item) => (
            <button
              key={item.key || 'all'}
              type="button"
              className={item.key === mode ? 'app-tab app-tab--active' : 'app-tab'}
              onClick={() => setMode(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          <button type="button" className="app-button" onClick={() => void handleExportHtml()}>
            导出 HTML
          </button>
          <button
            type="button"
            className="app-button app-button--ghost"
            onClick={() => void handleExportContract()}
          >
            导出契约包
          </button>
        </div>
        {message ? (
          <p className="app-muted" style={{ marginTop: 8 }}>
            {message}
          </p>
        ) : null}
      </div>

      {/* 行程内容：100% 来自共享包的同源渲染器 */}
      <TripHtmlView data={plan.itinerary} filter={filter} />
    </>
  );
}
