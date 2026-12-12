/**
 * 计划列表页。
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import { AppShell } from '../components/AppShell';
import { EmptyState } from '../components/EmptyState';
import { getRepository } from '../data/repository';
import { formatRelative } from '../lib/format';

/** 计划列表页。 */
export function PlanListPage(): JSX.Element {
  const repository = getRepository();
  const { data, isPending, isError, error } = useQuery({
    queryKey: ['plans'],
    queryFn: () => repository.listPlans(),
  });

  return (
    <AppShell title="我的计划">
      {isPending ? <p className="app-muted">加载中…</p> : null}
      {isError ? (
        <div className="app-card app-error">
          <p>{(error as Error).message}</p>
        </div>
      ) : null}
      {data && data.length === 0 ? (
        <EmptyState
          title="还没有计划"
          description="创建第一个旅行计划，然后导入 AI 生成的行程。"
          action={
            <Link className="app-button" to="/plans">
              前往计划
            </Link>
          }
        />
      ) : null}
      {data && data.length > 0 ? (
        <ul className="app-list">
          {data.map((plan) => (
            <li className="app-list__item" key={plan.id}>
              <div className="app-list__main">
                <Link to={`/plans/${plan.id}`} className="app-list__title app-truncate">
                  {plan.name}
                </Link>
                <div className="app-muted app-truncate">
                  {plan.subtitle ?? plan.destinations.join(' · ')}
                </div>
                <div className="app-muted">更新于 {formatRelative(plan.updated_at)}</div>
              </div>
              <Link className="app-button app-button--ghost" to={`/plans/${plan.id}`}>
                打开
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </AppShell>
  );
}
