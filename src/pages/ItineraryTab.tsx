/**
 * 行程 Tab。
 * ---------------------------------------------------------------
 * 行程内容**完全**来自共享包的 `renderTripHtml`（`TripHtmlView` 负责挂载）。
 *
 * 本 Tab 只保留**宿主独有的动作**：导出 HTML / 导出契约包。
 * 日期与交通方式筛选由渲染器自带的 chip 提供（同一份状态机），
 * 宿主不再重复画一遍 —— 否则同一个筛选会出现两个控件、两份状态。
 */
import { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { renderTripHtml } from '@tripatlas/shared/renderer';
import { exportContractPackage } from '@tripatlas/shared/export';

import { Icon } from '../components/Icon';
import { TripHtmlView } from '../components/TripHtmlView';
import { exportTextFile } from '../platform/file';
import type { PlanDetailContext } from './PlanDetailPage';

/** 行程 Tab。 */
export function ItineraryTab(): JSX.Element {
  const { plan } = useOutletContext<PlanDetailContext>();
  const [message, setMessage] = useState<string | null>(null);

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
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          marginBottom: 12,
          flexWrap: 'wrap',
        }}
      >
        <span className="app-muted" style={{ flex: 1, fontSize: 12.5 }}>
          {plan.itinerary.days.length} 天 · {plan.itinerary.places.length} 个地点
        </span>
        <button
          type="button"
          className="app-button app-button--ghost app-button--sm"
          onClick={() => void handleExportHtml()}
        >
          <Icon name="upload" size={15} />
          导出 HTML
        </button>
        <button
          type="button"
          className="app-button app-button--ghost app-button--sm"
          onClick={() => void handleExportContract()}
        >
          导出契约包
        </button>
      </div>

      {message ? (
        <p className="app-muted" style={{ marginBottom: 10, fontSize: 12.5 }}>
          {message}
        </p>
      ) : null}

      {/* 行程内容：100% 来自共享包的同源渲染器（嵌入模式：填满宿主、自带分段控件） */}
      <TripHtmlView data={plan.itinerary} options={{ layout: 'embedded' }} />
    </>
  );
}
