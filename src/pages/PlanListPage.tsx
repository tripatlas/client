/**
 * 计划列表页。
 * ---------------------------------------------------------------
 * 除了列表本身，这里还承担两个「数据源相关」的入口：
 * - 本地数据合并卡片（连上服务端后，把本地记的账合并上去）；
 * - 连接信息页脚（当前连的哪个服务端 / 切回本地）。
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import { AppShell } from '../components/AppShell';
import { EmptyState } from '../components/EmptyState';
import { LocalDataMerge } from '../components/LocalDataMerge';
import { getRepository } from '../data/repository';
import { formatRelative } from '../lib/format';
import { useConnection } from '../state/useConnection';

/** 连接信息页脚。 */
function ConnectionFooter(): JSX.Element {
  const connection = useConnection();
  return (
    <div className="app-card">
      <h2 className="app-card__title">数据源</h2>
      <p className="app-muted" style={{ wordBreak: 'break-all' }}>
        {connection.mode === 'local'
          ? '本地模式：数据只保存在这台设备上，未连接服务端。'
          : `已连接：${connection.base_url}`}
      </p>
      <Link className="app-button app-button--ghost app-button--block" to="/login">
        {connection.mode === 'local' ? '连接服务端 / 登录' : '切换服务端或账号'}
      </Link>
    </div>
  );
}

/** 计划列表页。 */
export function PlanListPage(): JSX.Element {
  const repository = getRepository();
  const { data, isPending, isError, error } = useQuery({
    queryKey: ['plans'],
    queryFn: () => repository.listPlans(),
  });

  return (
    <AppShell
      title="我的计划"
      actions={
        <Link className="app-button app-button--ghost" to="/plans/new" data-testid="create-plan-entry">
          新建
        </Link>
      }
    >
      <LocalDataMerge />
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
            <Link className="app-button" to="/plans/new" data-testid="create-plan-empty">
              ＋ 新建计划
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
      <ConnectionFooter />
    </AppShell>
  );
}
