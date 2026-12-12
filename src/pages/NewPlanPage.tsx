/**
 * 新建计划页。
 * ---------------------------------------------------------------
 * 【为什么需要这个页面】产品**不预置任何演示数据**，本地库从空开始；
 * 没有建计划入口，用户第一次进来就没有任何可操作的对象。
 *
 * 表单只收集「计划级」字段（名称 / 出发地 / 目的地 / 人数 / 起止日期），
 * **不收集任何行程内容** —— 行程只能通过导入 AI 产出的 HTML 进来，
 * 账单只能由用户在记账页自己记。
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { AppShell } from '../components/AppShell';
import { getRepository } from '../data/repository';
import { queryClient } from '../state/queryClient';

/** 新建计划页。 */
export function NewPlanPage(): JSX.Element {
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [origin, setOrigin] = useState('');
  const [destinations, setDestinations] = useState('');
  const [headcount, setHeadcount] = useState('2');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (): Promise<void> => {
    if (!name.trim()) {
      setError('请填写计划名称');
      return;
    }
    if (startDate && endDate && endDate < startDate) {
      setError('返回日期不能早于出发日期');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const plan = await getRepository().createPlan({
        name: name.trim(),
        ...(origin.trim() ? { origin: origin.trim() } : {}),
        destinations: destinations
          .split(/[,，、]/)
          .map((item) => item.trim())
          .filter((item) => item !== ''),
        headcount: Number(headcount) > 0 ? Number(headcount) : 1,
        ...(startDate ? { start_date: startDate } : {}),
        ...(endDate ? { end_date: endDate } : {}),
      });
      await queryClient.invalidateQueries({ queryKey: ['plans'] });
      navigate(`/plans/${plan.id}/itinerary`, { replace: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '创建失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell title="新建计划" backTo="/plans">
      <div className="app-card">
        <h2 className="app-card__title">计划信息</h2>
        <p className="app-muted">先建一个空计划，随后导入 AI 生成的行程；账单在「记账」里自己记。</p>

        <label className="app-field">
          <span className="app-field__label">计划名称</span>
          <input
            className="app-input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="例如：五一婺源三日"
            data-testid="new-plan-name"
          />
        </label>

        <label className="app-field">
          <span className="app-field__label">出发地</span>
          <input
            className="app-input"
            value={origin}
            onChange={(event) => setOrigin(event.target.value)}
            placeholder="例如：杭州"
            data-testid="new-plan-origin"
          />
        </label>

        <label className="app-field">
          <span className="app-field__label">目的地（多个用逗号分隔）</span>
          <input
            className="app-input"
            value={destinations}
            onChange={(event) => setDestinations(event.target.value)}
            placeholder="例如：婺源、三清山"
            data-testid="new-plan-destinations"
          />
        </label>

        <label className="app-field">
          <span className="app-field__label">出行人数</span>
          <input
            className="app-input"
            type="number"
            min={1}
            value={headcount}
            onChange={(event) => setHeadcount(event.target.value)}
            data-testid="new-plan-headcount"
          />
        </label>

        <label className="app-field">
          <span className="app-field__label">出发日期（可空）</span>
          <input
            className="app-input"
            type="date"
            value={startDate}
            onChange={(event) => setStartDate(event.target.value)}
            data-testid="new-plan-start"
          />
        </label>

        <label className="app-field">
          <span className="app-field__label">返回日期（可空）</span>
          <input
            className="app-input"
            type="date"
            value={endDate}
            onChange={(event) => setEndDate(event.target.value)}
            data-testid="new-plan-end"
          />
        </label>

        {error ? (
          <div className="app-card app-error" data-testid="new-plan-error">
            {error}
          </div>
        ) : null}

        <button
          className="app-button app-button--block"
          type="button"
          onClick={() => void handleSubmit()}
          disabled={busy}
          data-testid="new-plan-submit"
        >
          {busy ? '创建中…' : '创建计划'}
        </button>
      </div>
    </AppShell>
  );
}
