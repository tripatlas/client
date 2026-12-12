/**
 * 空状态：每个空态都必须有主行动。
 */
import type { ReactNode } from 'react';

interface EmptyStateProps {
  /** 标题。 */
  title: string;
  /** 说明文字。 */
  description?: string;
  /** 主行动。 */
  action?: ReactNode;
}

/** 空状态。 */
export function EmptyState({ title, description, action }: EmptyStateProps): JSX.Element {
  return (
    <div className="app-card">
      <h2 className="app-card__title">{title}</h2>
      {description ? <p className="app-muted">{description}</p> : null}
      {action ? <div style={{ marginTop: 10 }}>{action}</div> : null}
    </div>
  );
}
