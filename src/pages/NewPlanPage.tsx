/**
 * 新建计划页（**只要一个名称**）。
 * ---------------------------------------------------------------
 * 【为什么先只要名称】建计划是门槛最低的动作 —— 用户此刻脑子里只有一个名字，
 * 不该先被「出发地 / 目的地 / 日期 / 人数」拦住。
 * 创建成功后**直接进入「补充计划资料」页**（`/plans/:id/profile`），
 * 那里可以一次填完，也可以跳过，之后从计划详情的「⋯ → 补充计划资料」回来。
 *
 * 【不预置任何演示数据】产品不预置演示计划 / 行程 / 账单：
 * 本地库从空开始，行程只能通过导入 AI 产出的 HTML 进来。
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (): Promise<void> => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError('请填写计划名称');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const plan = await getRepository().createPlan({ name: trimmed });
      await queryClient.invalidateQueries({ queryKey: ['plans'] });
      // 创建后直接去补资料（可跳过）
      navigate(`/plans/${plan.id}/profile`, { replace: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '创建失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell title="新建计划" backTo="/plans">
      <p className="app-muted" style={{ marginBottom: 12, fontSize: 12.5, lineHeight: 1.7 }}>
        先起个名字就行。出发地、日期、人数这些，下一步再补。
      </p>

      <div className="app-card">
        <label className="app-field">
          <span className="app-field__label">计划名称</span>
          <input
            className="app-input"
            value={name}
            maxLength={40}
            autoFocus
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void handleSubmit();
            }}
            placeholder="例如：五一婺源三日"
            data-testid="new-plan-name"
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
          {busy ? '创建中…' : '创建并补充资料'}
        </button>
      </div>
    </AppShell>
  );
}
