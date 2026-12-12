/**
 * 计划详情页（Tab 容器）。
 * ---------------------------------------------------------------
 * 路由表与平台仓的 Web 端**同构**（路径、参数名完全一致）：
 * `/plans/:planId/{itinerary|expenses|team|import}`。
 * 行程数据通过 `Outlet context` 下发给各 Tab，避免重复请求。
 *
 * 一级分区放在**底部导航**（移动端拇指可达），页面顶栏只承载「当前在哪」与页面级动作。
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NavLink, Outlet, useNavigate, useParams } from 'react-router-dom';

import { AppShell } from '../components/AppShell';
import { Icon, type IconName } from '../components/Icon';
import type { PlanDetail } from '../api/types';
import { getRepository } from '../data/repository';
import { useSessionStore } from '../state/sessionStore';

/** Tab 上下文。 */
export interface PlanDetailContext {
  /** 计划详情（含最新行程版本与能力清单）。 */
  plan: PlanDetail;
}

/** Tab 定义（与路由表的路径一一对应）。 */
const TABS: ReadonlyArray<{ key: string; label: string; icon: IconName }> = [
  // 「今日」是执行视角（当前走到哪一步 + 快捷记账），默认落点；
  // 「行程」是浏览视角（整份行程 + 筛选）；「导入」收进右上角菜单，不占一级位置。
  { key: 'live', label: '今日', icon: 'compass' },
  { key: 'itinerary', label: '行程', icon: 'route' },
  { key: 'expenses', label: '记账', icon: 'wallet' },
  { key: 'team', label: '团队', icon: 'users' },
];

/** 计划详情页。 */
export function PlanDetailPage(): JSX.Element {
  const { planId = '' } = useParams();
  const navigate = useNavigate();
  const repository = getRepository();
  const signOut = useSessionStore((state) => state.signOut);
  const [sheetOpen, setSheetOpen] = useState(false);

  const { data: plan, isPending, isError, error } = useQuery({
    queryKey: ['plan', planId],
    queryFn: () => repository.getPlan(planId),
  });

  return (
    <AppShell
      title={plan?.name ?? '计划详情'}
      subtitle={
        plan
          ? `${plan.destinations.join(' · ') || '目的地待定'} · ${plan.itinerary.days.length} 天`
          : undefined
      }
      backTo="/plans"
      actions={
        <button
          type="button"
          className="app-iconbtn"
          aria-label="更多操作"
          onClick={() => setSheetOpen(true)}
        >
          <Icon name="more" size={20} />
        </button>
      }
      tabbar={
        plan ? (
          <>
            {TABS.map((tab) => (
              <NavLink
                key={tab.key}
                to={`/plans/${plan.id}/${tab.key}`}
                className={({ isActive }) =>
                  isActive ? 'app-tabbar__item app-tabbar__item--active' : 'app-tabbar__item'
                }
              >
                <Icon name={tab.icon} className="app-tabbar__icon" />
                <span>{tab.label}</span>
              </NavLink>
            ))}
          </>
        ) : null
      }
    >
      {isPending ? <p className="app-muted">加载中…</p> : null}
      {isError ? (
        <div className="app-card app-error">
          <p>{(error as Error).message}</p>
        </div>
      ) : null}

      {plan ? <Outlet context={{ plan } satisfies PlanDetailContext} /> : null}

      {/* 「⋯」是菜单，不是危险动作本身：删除/退出都要在这里显式点一次 */}
      {sheetOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="更多操作"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 60,
            display: 'flex',
            alignItems: 'flex-end',
            background: 'rgba(16,24,40,.42)',
          }}
          onClick={() => setSheetOpen(false)}
        >
          <div
            style={{
              width: '100%',
              background: 'var(--app-surface)',
              borderRadius: '20px 20px 0 0',
              padding: '12px 12px calc(14px + env(safe-area-inset-bottom))',
              boxShadow: 'var(--app-shadow-lg)',
            }}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="app-button app-button--ghost app-button--block"
              style={{ justifyContent: 'flex-start', marginBottom: 8 }}
              onClick={() => {
                setSheetOpen(false);
                navigate(`/plans/${planId}/import`);
              }}
            >
              导入行程（HTML / JSON）
            </button>
            <button
              type="button"
              className="app-button app-button--ghost app-button--block"
              style={{ justifyContent: 'flex-start', marginBottom: 8 }}
              onClick={() => {
                setSheetOpen(false);
                navigate(`/plans/${planId}/profile`);
              }}
            >
              补充计划资料
            </button>
            <button
              type="button"
              className="app-button app-button--ghost app-button--block"
              style={{ justifyContent: 'flex-start', marginBottom: 8 }}
              onClick={() => {
                setSheetOpen(false);
                navigate('/login');
              }}
            >
              切换服务端或账号
            </button>
            <button
              type="button"
              className="app-button app-button--ghost app-button--block"
              style={{ justifyContent: 'flex-start', color: 'var(--app-danger)' }}
              onClick={() => {
                setSheetOpen(false);
                signOut();
              }}
            >
              退出登录
            </button>
            <button
              type="button"
              className="app-button app-button--block"
              style={{ marginTop: 10 }}
              onClick={() => setSheetOpen(false)}
            >
              取消
            </button>
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}
