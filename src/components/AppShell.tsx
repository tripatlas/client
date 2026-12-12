/**
 * 应用外壳（顶栏 + 内容区）。
 * ---------------------------------------------------------------
 * 只负责布局与导航，不含业务规则。
 * 顶栏右侧展示**运行模式**（本地 / 已连接）与运行环境，便于现场排查。
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { getDeviceInfo } from '../platform/device';
import { useConnection } from '../state/useConnection';
import { SyncBadge } from './SyncBadge';

interface AppShellProps {
  /** 顶栏标题。 */
  title: string;
  /** 顶栏右侧内容。 */
  actions?: ReactNode;
  /** 返回链接（存在时显示返回按钮）。 */
  backTo?: string;
  /** 主内容。 */
  children: ReactNode;
}

/** 应用外壳。 */
export function AppShell({ title, actions, backTo, children }: AppShellProps): JSX.Element {
  const connection = useConnection();
  const device = getDeviceInfo();
  const badge = connection.mode === 'local' ? '本地模式' : '已连接';
  const platform = device.native ? ` · ${device.platform}` : '';
  const badgeTitle =
    connection.mode === 'local'
      ? '数据保存在本机，未连接服务端'
      : `服务端：${connection.base_url}`;

  return (
    <div className="app-shell">
      <header className="app-header">
        {backTo ? (
          <Link
            to={backTo}
            className="app-button app-button--ghost"
            style={{
              minHeight: 32,
              padding: '0 10px',
              color: '#fff',
              borderColor: 'rgba(255,255,255,.4)',
            }}
            aria-label="返回"
          >
            ←
          </Link>
        ) : null}
        <div className="app-header__title">{title}</div>
        <SyncBadge />
        <span className="app-header__badge" title={badgeTitle}>
          {badge}
          {platform}
        </span>
        {actions}
      </header>
      <main className="app-main">{children}</main>
    </div>
  );
}
