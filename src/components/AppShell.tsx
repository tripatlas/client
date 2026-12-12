/**
 * 应用外壳（顶栏 + 内容区 + 可选底部导航）。
 * ---------------------------------------------------------------
 * 只负责布局与导航，不含业务规则。
 * 顶栏右侧展示**运行模式**（本地 / 已连接）与运行环境，便于现场排查。
 *
 * 【导航层级（移动端）】
 * - 顶栏 = 当前页面（返回 + 标题 + 页面级动作）；
 * - 底部导航 = 计划内的一级分区（行程 / 记账 / 团队 / 导入）。
 *   行程页内部的「行程 / 费用 / 总览」是渲染器自带的分段控件，属于二级视图，
 *   两者视觉形态刻意不同（底部图标 vs 分段胶囊），避免「两层一模一样的 Tab」。
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { getDeviceInfo } from '../platform/device';
import { useConnection } from '../state/useConnection';
import { Icon } from './Icon';
import { SyncBadge } from './SyncBadge';

interface AppShellProps {
  /** 顶栏标题。 */
  title: string;
  /** 顶栏副标题（可选）。 */
  subtitle?: string;
  /** 顶栏右侧内容。 */
  actions?: ReactNode;
  /** 返回链接（存在时显示返回按钮）。 */
  backTo?: string;
  /** 是否使用品牌色顶栏（仅首页）。 */
  brand?: boolean;
  /** 底部导航（存在时给内容留出安全间距）。 */
  tabbar?: ReactNode;
  /** 主内容。 */
  children: ReactNode;
}

/** 应用外壳。 */
export function AppShell({
  title,
  subtitle,
  actions,
  backTo,
  brand = false,
  tabbar,
  children,
}: AppShellProps): JSX.Element {
  const connection = useConnection();
  const device = getDeviceInfo();
  const badge = connection.mode === 'local' ? '本地模式' : '已连接';
  const platform = device.native ? ` · ${device.platform}` : '';
  const badgeTitle =
    connection.mode === 'local'
      ? '数据保存在本机，未连接服务端'
      : `服务端：${connection.base_url}`;

  return (
    <div className={tabbar ? 'app-shell app-shell--tabbar' : 'app-shell'}>
      <header className={brand ? 'app-header app-header--brand' : 'app-header'}>
        {backTo ? (
          <Link to={backTo} className="app-iconbtn" aria-label="返回">
            <Icon name="back" />
          </Link>
        ) : null}
        <div className="app-header__title">
          {title}
          {subtitle ? <span className="app-header__sub">{subtitle}</span> : null}
        </div>
        <SyncBadge />
        <span className="app-header__badge" title={badgeTitle}>
          {badge}
          {platform}
        </span>
        {actions}
      </header>
      <main className="app-main">{children}</main>
      {tabbar ? <nav className="app-tabbar">{tabbar}</nav> : null}
    </div>
  );
}
