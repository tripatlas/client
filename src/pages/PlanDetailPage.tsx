/**
 * 计划详情页（Tab 容器）。
 * ---------------------------------------------------------------
 * 路由表与平台仓的 Web 端**同构**（路径、参数名完全一致）：
 * `/plans/:planId/{itinerary|expenses|team|import}`。
 * 行程数据通过 `Outlet context` 下发给各 Tab，避免重复请求。
 */
import { useQuery } from '@tanstack/react-query';
import { NavLink, Outlet, useParams } from 'react-router-dom';

import { AppShell } from '../components/AppShell';
import type { PlanDetail } from '../api/types';
import { getRepository } from '../data/repository';
import { useSessionStore } from '../state/sessionStore';

/** Tab 上下文。 */
export interface PlanDetailContext {
  /** 计划详情（含最新行程版本与能力清单）。 */
  plan: PlanDetail;
}

/** Tab 定义（与路由表的路径一一对应）。 */
const TABS = [
  { key: 'itinerary', label: '行程' },
  { key: 'expenses', label: '记账' },
  { key: 'team', label: '团队' },
  { key: 'import', label: '导入' },
] as const;

/** 计划详情页。 */
export function PlanDetailPage(): JSX.Element {
  const { planId = '' } = useParams();
  const repository = getRepository();
  const signOut = useSessionStore((state) => state.signOut);

  const { data: plan, isPending, isError, error } = useQuery({
    queryKey: ['plan', planId],
    queryFn: () => repository.getPlan(planId),
  });

  return (
    <AppShell
      title={plan?.name ?? '计划详情'}
      backTo="/plans"
      actions={
        <button
          type="button"
          className="app-header__badge"
          style={{ border: 'none', cursor: 'pointer' }}
          onClick={() => {
            signOut();
          }}
        >
          退出
        </button>
      }
    >
      {isPending ? <p className="app-muted">加载中…</p> : null}
      {isError ? (
        <div className="app-card app-error">
          <p>{(error as Error).message}</p>
        </div>
      ) : null}

      {plan ? (
        <>
          <nav className="app-tabs" aria-label="计划功能">
            {TABS.map((tab) => (
              <NavLink
                key={tab.key}
                to={`/plans/${plan.id}/${tab.key}`}
                className={({ isActive }) => (isActive ? 'app-tab app-tab--active' : 'app-tab')}
              >
                {tab.label}
              </NavLink>
            ))}
          </nav>
          <Outlet context={{ plan } satisfies PlanDetailContext} />
        </>
      ) : null}
    </AppShell>
  );
}
