/**
 * 404 页。
 */
import { Link } from 'react-router-dom';

import { AppShell } from '../components/AppShell';

/** 404 页。 */
export function NotFoundPage(): JSX.Element {
  return (
    <AppShell title="页面不存在">
      <div className="app-card">
        <h2 className="app-card__title">404</h2>
        <p className="app-muted">你访问的页面不存在或已被移除。</p>
        <Link className="app-button" to="/plans" style={{ marginTop: 10 }}>
          回到计划列表
        </Link>
      </div>
    </AppShell>
  );
}
