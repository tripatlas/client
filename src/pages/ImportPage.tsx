/**
 * 导入向导（通道选择 → 解析 → 预检 → 落地）。
 * ---------------------------------------------------------------
 * 【解析与校验唯一来源】`parseImport`（`@tripatlas/shared/parser`）：
 * 通道检测、7 维校验、L0–L3 定级、问题列表全部来自共享包；
 * 本页只负责**展示预检结果**与**收集用户决策**。
 *
 * 注意：**默认不自动应用修复** —— 保持「导出 → 解析 → 再导出」的往返无损，
 * 是否应用某条修复由用户在预检面板逐条决定。
 */
import { useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import { parseImport, type ParseResult } from '@tripatlas/shared/parser';

import { getRepository } from '../data/repository';
import type { PlanDetailContext } from './PlanDetailPage';

/** 严重度中文标签。 */
const SEVERITY_LABELS: Readonly<Record<string, string>> = {
  blocking: '阻断',
  warn: '警告',
  info: '提示',
};

/** 导入向导页。 */
export function ImportPage(): JSX.Element {
  const { plan } = useOutletContext<PlanDetailContext>();
  const navigate = useNavigate();
  const repository = getRepository();

  const [payload, setPayload] = useState('');
  const [result, setResult] = useState<ParseResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  const handleParse = (): void => {
    setError(null);
    if (!payload.trim()) {
      setError('请先粘贴要导入的内容（HTML 或 JSON）');
      return;
    }
    try {
      setResult(parseImport(payload));
    } catch (err) {
      setError(err instanceof Error ? err.message : '解析失败');
    }
  };

  const handleImport = async (): Promise<void> => {
    if (!result) return;
    setError(null);
    setImporting(true);
    try {
      await repository.importItinerary(plan.id, {
        payload,
        import_level: result.level,
        client_mutation_id: `client-${Date.now()}`,
      });
      navigate(`/plans/${plan.id}/itinerary`, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入失败');
    } finally {
      setImporting(false);
    }
  };

  return (
    <>
      <div className="app-card">
        <h2 className="app-card__title">粘贴导入内容</h2>
        <p className="app-muted">
          支持 AI 产出的完整 HTML（含数据区标记）或纯 JSON。导入**只覆盖行程域**，
          账单永不受影响。
        </p>
        <textarea
          className="app-textarea"
          value={payload}
          onChange={(event) => setPayload(event.target.value)}
          placeholder="在此粘贴 AI 生成的行程 HTML / JSON…"
          aria-label="导入内容"
        />
        <button type="button" className="app-button" style={{ marginTop: 10 }} onClick={handleParse}>
          解析并预检
        </button>
        {error ? (
          <p className="app-muted" style={{ marginTop: 8, color: '#b91c1c' }} role="alert">
            {error}
          </p>
        ) : null}
      </div>

      {result ? (
        <>
          <div className="app-card">
            <h2 className="app-card__title">预检结果</h2>
            <div className="app-stats">
              <div className="app-stat">
                <div className="app-stat__label">通道</div>
                <div className="app-stat__value">{result.channel}</div>
              </div>
              <div className="app-stat">
                <div className="app-stat__label">级别</div>
                <div className="app-stat__value">{result.level}</div>
              </div>
              <div className="app-stat">
                <div className="app-stat__label">行程日</div>
                <div className="app-stat__value">{result.summary.days}</div>
              </div>
              <div className="app-stat">
                <div className="app-stat__label">地点</div>
                <div className="app-stat__value">{result.summary.places}</div>
              </div>
            </div>
            {result.skeletonMismatch ? (
              <p className="app-muted" style={{ marginTop: 8 }}>
                ⚠️ 骨架指纹不匹配：该内容可能不是由本应用导出的，导入前请人工确认。
              </p>
            ) : null}
            {result.issues.length === 0 ? (
              <p className="app-muted" style={{ marginTop: 8 }}>
                没有发现问题，可以直接导入。
              </p>
            ) : (
              <ul className="app-list" style={{ marginTop: 8 }}>
                {result.issues.map((issue, index) => (
                  <li className="app-list__item" key={`${issue.code}-${index}`}>
                    <div className="app-list__main">
                      <div className="app-list__title">
                        [{SEVERITY_LABELS[issue.severity] ?? issue.severity}] {issue.message}
                      </div>
                      <div className="app-muted">
                        {issue.code} · {issue.location.label}
                      </div>
                      {issue.autoFix ? (
                        <div className="app-muted">建议：{issue.autoFix.label}</div>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {result.payload ? (
              <button
                type="button"
                className="app-button"
                style={{ marginTop: 10 }}
                disabled={importing}
                onClick={() => void handleImport()}
              >
                {importing ? '导入中…' : '确认导入（仅行程域）'}
              </button>
            ) : (
              <p className="app-muted" style={{ marginTop: 8 }}>
                当前级别无法自动导入，请按提示修正后重试。
              </p>
            )}
          </div>
        </>
      ) : null}
    </>
  );
}
