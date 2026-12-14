/**
 * 路由表（**与平台仓的 Web 端同构**）。
 * ---------------------------------------------------------------
 * 核心计划路由与平台仓的 Web 端一致；管理 / 模板 / 版本页仅 Web 端有。区别只在**导航实现**：
 * 客户端跑在 Capacitor WebView 里（`https://localhost` scheme），
 * 因此使用 **hash 路由**（`createHashRouter`），
 * 既能在浏览器里直接调试，也能被 WebView 正确加载。
 *
 * | 路径 | 页面 | 权限 |
 * |---|---|---|
 * | `/login` | 登录 | 公开 |
 * | `/plans` | 计划列表 | 登录 |
 * | `/plans/new` | 新建计划 | 登录 |
 * | `/plans/:planId` | 计划详情（重定向到 itinerary） | 成员 |
 * | `/plans/:planId/profile` | 补充计划资料 | 成员 |
 * | `/plans/:planId/live` | 行程执行（当前节点 + 快捷记账） | 成员 |
 * | `/plans/:planId/itinerary` | 行程 Tab | 成员 |
 * | `/plans/:planId/expenses` | 记账 Tab | 成员（写需 C05） |
 * | `/plans/:planId/team` | 团队与权限 | 成员 |
 * | `/plans/:planId/import` | 导入向导 | 成员（写需 C03） |
 * | `/s/:token` | 分享只读页 | 匿名（token 有效） |
 * | `*` | 404 | — |
 */
import { Navigate, Outlet, createHashRouter, useLocation, useNavigate, type RouteObject } from 'react-router-dom';
import { useEffect } from 'react';

import { ImportPage } from './pages/ImportPage';
import { ItineraryTab } from './pages/ItineraryTab';
import { LiveTripPage } from './pages/LiveTripPage';
import { ExpenseTab } from './pages/ExpenseTab';
import { LoginPage } from './pages/LoginPage';
import { NewPlanPage } from './pages/NewPlanPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { PlanDetailPage } from './pages/PlanDetailPage';
import { PlanListPage } from './pages/PlanListPage';
import { PlanProfilePage } from './pages/PlanProfilePage';
import { SharePage } from './pages/SharePage';
import { TeamTab } from './pages/TeamTab';
import { registerBackButton } from './platform/device';
import { useSessionStore } from './state/sessionStore';

/**
 * 登录守卫。
 *
 * 守卫只负责**体验**；每个 API 仍由服务端强制鉴权。
 */
function RequireAuth(): JSX.Element {
  const token = useSessionStore((state) => state.token);
  const location = useLocation();
  const navigate = useNavigate();

  // 原生返回键：优先回到上一页，没有历史时回到计划列表。
  useEffect(() => {
    let dispose = (): void => undefined;
    void registerBackButton(() => {
      if (window.history.length > 1) {
        navigate(-1);
        return true;
      }
      navigate('/plans');
      return true;
    }).then((cleanup) => {
      dispose = cleanup;
    });
    return () => dispose();
  }, [navigate]);

  if (!token) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  return <Outlet />;
}

/** 路由表（导出以便测试断言）。 */
export const routes: RouteObject[] = [
  { path: '/login', element: <LoginPage /> },
  { path: '/s/:token', element: <SharePage /> },
  {
    path: '/',
    element: <RequireAuth />,
    children: [
      { index: true, element: <Navigate to="/plans" replace /> },
      { path: 'plans', element: <PlanListPage /> },
      { path: 'plans/new', element: <NewPlanPage /> },
      {
        path: 'plans/:planId',
        element: <PlanDetailPage />,
        children: [
          { index: true, element: <Navigate to="live" replace /> },
          { path: 'profile', element: <PlanProfilePage /> },
          { path: 'live', element: <LiveTripPage /> },
          { path: 'itinerary', element: <ItineraryTab /> },
          { path: 'expenses', element: <ExpenseTab /> },
          { path: 'team', element: <TeamTab /> },
          { path: 'import', element: <ImportPage /> },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
];

/** 创建应用路由实例。 */
export function createAppRouter(): ReturnType<typeof createHashRouter> {
  return createHashRouter(routes);
}
