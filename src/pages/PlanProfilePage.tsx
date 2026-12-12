/**
 * 计划「资料补充」页。
 * ---------------------------------------------------------------
 * 新建计划只填名称，其余基础信息在这里补 —— **完全可跳过**：
 * 行程可以先导入，日期 / 人数以后再填。
 *
 * 【红线 · 基础资料只在这里改】
 * 导入 HTML / JSON 只替换「行程内容」，不会覆盖这里填的名称 / 出发地 / 目的地 / 人数。
 */
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { AppShell } from '../components/AppShell';
import { Icon } from '../components/Icon';
import { getRepository } from '../data/repository';
import type { PlanDetail } from '../api/types';

/** 表单状态。 */
interface FormState {
  name: string;
  origin: string;
  destinations: string;
  date_from: string;
  date_to: string;
  headcount: string;
}

/** 拆分目的地（中英文逗号 / 顿号 / 斜杠都算分隔）。 */
function splitDestinations(text: string): string[] {
  return text
    .split(/[,，、/|]+/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

/** 资料补充页。 */
export function PlanProfilePage(): JSX.Element {
  const { planId = '' } = useParams();
  const navigate = useNavigate();
  const repository = getRepository();

  const [plan, setPlan] = useState<PlanDetail | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    repository
      .getPlan(planId)
      .then((row) => {
        if (cancelled) return;
        setPlan(row);
        setForm({
          name: row.name,
          origin: row.origin ?? '',
          destinations: (row.destinations ?? []).join('、'),
          date_from: row.itinerary.meta.date_from ?? '',
          date_to: row.itinerary.meta.date_to ?? '',
          headcount: String(row.headcount ?? row.itinerary.meta.travelers ?? 1),
        });
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [planId, repository]);

  const patch = (next: Partial<FormState>): void => {
    setForm((prev) => (prev ? { ...prev, ...next } : prev));
    setSaved(false);
  };

  const handleSave = async (thenGo: boolean): Promise<void> => {
    if (!form) return;
    const name = form.name.trim();
    if (!name) {
      setError('计划名称不能为空');
      return;
    }
    if (form.date_from && form.date_to && form.date_to < form.date_from) {
      setError('返回日期不能早于出发日期');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await repository.updatePlan(planId, {
        name,
        origin: form.origin.trim(),
        destinations: splitDestinations(form.destinations),
        headcount: Math.max(1, Number.parseInt(form.headcount, 10) || 1),
        ...(form.date_from ? { start_date: form.date_from } : {}),
        ...(form.date_to ? { end_date: form.date_to } : {}),
      });
      setSaved(true);
      if (thenGo) navigate(`/plans/${planId}/itinerary`, { replace: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell title="补充计划资料" backTo={`/plans/${planId}/itinerary`}>
      {loading ? <p className="app-muted">加载中…</p> : null}

      {!loading && !form ? (
        <div className="app-card app-error">
          <p>{error ?? '计划不存在或已被删除'}</p>
        </div>
      ) : null}

      {form ? (
        <>
          <p className="app-muted" style={{ marginBottom: 12, fontSize: 12.5, lineHeight: 1.7 }}>
            {plan?.name ? `${plan.name} · ` : ''}
            这些信息决定 AI 提示词的内容，也会作为行程的基准 —— 导入不会覆盖它们。
          </p>

          <div className="app-card">
            <label className="app-field">
              <span className="app-field__label">计划名称</span>
              <input
                className="app-input"
                value={form.name}
                maxLength={40}
                onChange={(event) => patch({ name: event.target.value })}
              />
            </label>

            <label className="app-field">
              <span className="app-field__label">出发地</span>
              <input
                className="app-input"
                placeholder="例：杭州"
                value={form.origin}
                onChange={(event) => patch({ origin: event.target.value })}
              />
            </label>

            <label className="app-field">
              <span className="app-field__label">目的地</span>
              <input
                className="app-input"
                placeholder="多个用「、」分隔"
                value={form.destinations}
                onChange={(event) => patch({ destinations: event.target.value })}
              />
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label className="app-field">
                <span className="app-field__label">出发日期</span>
                <input
                  className="app-input"
                  type="date"
                  value={form.date_from}
                  onChange={(event) => patch({ date_from: event.target.value })}
                />
              </label>
              <label className="app-field">
                <span className="app-field__label">返回日期</span>
                <input
                  className="app-input"
                  type="date"
                  value={form.date_to}
                  onChange={(event) => patch({ date_to: event.target.value })}
                />
              </label>
            </div>

            <label className="app-field" style={{ marginBottom: 0 }}>
              <span className="app-field__label">人数</span>
              <input
                className="app-input"
                type="number"
                min={1}
                value={form.headcount}
                onChange={(event) => patch({ headcount: event.target.value })}
              />
            </label>
          </div>

          {error ? (
            <div className="app-card app-error">
              <p>{error}</p>
            </div>
          ) : null}
          {saved ? (
            <div className="app-card" style={{ background: 'var(--app-accent-soft)' }}>
              <p style={{ color: 'var(--app-accent)', fontSize: 13 }}>已保存。</p>
            </div>
          ) : null}

          <button
            type="button"
            className="app-button app-button--block"
            disabled={busy}
            onClick={() => void handleSave(true)}
          >
            {busy ? '保存中…' : '保存并去行程'}
          </button>
          <button
            type="button"
            className="app-button app-button--ghost app-button--block"
            style={{ marginTop: 10 }}
            disabled={busy}
            onClick={() => void handleSave(false)}
          >
            仅保存
          </button>
          <button
            type="button"
            className="app-button app-button--ghost app-button--block"
            style={{ marginTop: 10 }}
            onClick={() => navigate(`/plans/${planId}/itinerary`)}
          >
            稍后再说
            <Icon name="chevron-right" size={16} />
          </button>
        </>
      ) : null}
    </AppShell>
  );
}

export default PlanProfilePage;
