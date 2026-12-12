/**
 * 计划列表页（App 首页）。
 * ---------------------------------------------------------------
 * 除了列表本身，这里还承担两个「数据源相关」的入口：
 * - 本地数据合并卡片（连上服务端后，把本地记的账合并上去）；
 * - 连接信息卡片（当前连的哪个服务端 / 切回本地）。
 *
 * 视觉：卡片封面用**渐变占位**（没有真实照片时不假装有），
 * 让每个计划在列表里能被一眼区分，而不是一排长得一样的白块。
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import { AppShell } from '../components/AppShell';
import { EmptyState } from '../components/EmptyState';
import { Icon } from '../components/Icon';
import { LocalDataMerge } from '../components/LocalDataMerge';
import { getRepository } from '../data/repository';
import { formatRelative } from '../lib/format';
import { useConnection } from '../state/useConnection';

/** 封面渐变（按计划 id 稳定取色，同一个计划每次进来颜色不变）。 */
const COVERS: ReadonlyArray<readonly [string, string]> = [
  // 双端皆深：白字在两端的最小对比度 ≥ 5.0（浅色端会让「N 人」徽标读不清）
  ['#0f766e', '#115e59'],
  ['#1d4ed8', '#1e3a8a'],
  ['#b45309', '#78350f'],
  ['#6d28d9', '#4c1d95'],
  ['#be123c', '#881337'],
  ['#0e7490', '#164e63'],
];

/** 取封面渐变。 */
function coverOf(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) % 100000;
  const [from, to] = COVERS[hash % COVERS.length] ?? COVERS[0]!;
  return `linear-gradient(135deg, ${from} 0%, ${to} 100%)`;
}

/** 连接信息卡片。 */
function ConnectionCard(): JSX.Element {
  const connection = useConnection();
  return (
    <div className="app-card app-card--flat">
      <div className="app-card__header">
        <h2 className="app-card__title">数据源</h2>
        <span className="app-header__badge">
          {connection.mode === 'local' ? '本地' : '已连接'}
        </span>
      </div>
      <p className="app-muted" style={{ wordBreak: 'break-all', marginBottom: 12 }}>
        {connection.mode === 'local'
          ? '数据只保存在这台设备上，未连接服务端。'
          : connection.base_url}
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

  const count = data?.length ?? 0;

  return (
    <AppShell
      title="我的计划"
      subtitle={isPending ? '正在读取…' : count > 0 ? `${count} 个行程` : '开始规划第一段旅程'}
      brand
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
          description="创建一个旅行计划，然后导入 AI 生成的行程。"
          action={
            <Link className="app-button" to="/plans/new" data-testid="create-plan-empty">
              ＋ 新建计划
            </Link>
          }
        />
      ) : null}

      {data && data.length > 0 ? (
        <ul className="app-list" style={{ display: 'grid', gap: 12 }}>
          {data.map((plan) => (
            <li key={plan.id}>
              <Link
                to={`/plans/${plan.id}`}
                className="app-card"
                style={{ display: 'block', padding: 0, overflow: 'hidden', marginBottom: 0 }}
              >
                <div
                  style={{
                    background: coverOf(plan.id),
                    color: '#fff',
                    padding: '14px 16px',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 17,
                        fontWeight: 700,
                        letterSpacing: '-0.01em',
                        lineHeight: 1.35,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {plan.name}
                    </div>
                    <div
                      style={{
                        marginTop: 3,
                        fontSize: 12.5,
                        color: 'rgba(255,255,255,.86)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {plan.subtitle ?? (plan.destinations.join(' · ') || '目的地待定')}
                    </div>
                  </div>
                  {plan.headcount ? (
                    <span
                      style={{
                        flex: 'none',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '3px 9px',
                        borderRadius: 999,
                        background: 'rgba(255,255,255,.20)',
                        border: '1px solid rgba(255,255,255,.28)',
                        fontSize: 11.5,
                        fontWeight: 700,
                      }}
                    >
                      <Icon name="users" size={13} />
                      {plan.headcount} 人
                    </span>
                  ) : null}
                </div>

                <div
                  style={{
                    padding: '12px 16px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <span className="app-muted app-truncate" style={{ flex: 1 }}>
                    更新于 {formatRelative(plan.updated_at)}
                  </span>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 2,
                      color: 'var(--app-accent)',
                      fontSize: 13,
                      fontWeight: 650,
                    }}
                  >
                    查看行程
                    <Icon name="chevron-right" size={16} />
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}

      <ConnectionCard />

    </AppShell>
  );
}
