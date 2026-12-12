/**
 * 团队 Tab（成员 / 能力 / 分享链接）。
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { EmptyState } from '../components/EmptyState';
import { getRepository } from '../data/repository';
import { formatDate } from '../lib/format';
import { useOutletContext } from 'react-router-dom';
import type { PlanDetailContext } from './PlanDetailPage';

/** 成员角色中文名。 */
const ROLE_LABELS: Readonly<Record<string, string>> = {
  owner: '创建者',
  admin: '管理员',
  participant: '参与者',
};

/** 团队 Tab。 */
export function TeamTab(): JSX.Element {
  const { plan } = useOutletContext<PlanDetailContext>();
  const repository = getRepository();
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const membersQuery = useQuery({
    queryKey: ['members', plan.id],
    queryFn: () => repository.listMembers(plan.id),
  });

  const handleCreateShare = async (): Promise<void> => {
    setCreating(true);
    setError(null);
    try {
      const link = await repository.createShareLink(plan.id, {
        include_budget: true,
        show_members: false,
        include_notes: true,
      });
      const origin = typeof window === 'undefined' ? '' : window.location.origin;
      setShareUrl(`${origin}/#/s/${link.token}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建分享链接失败');
    } finally {
      setCreating(false);
    }
  };

  const members = membersQuery.data ?? [];

  return (
    <>
      <div className="app-card">
        <h2 className="app-card__title">成员与能力</h2>
        <p className="app-muted">
          当前能力：
          {plan.capabilities.length > 0 ? plan.capabilities.join(' / ') : '（无）'}
        </p>
        {membersQuery.isPending ? <p className="app-muted">加载中…</p> : null}
        {members.length === 0 ? (
          <EmptyState title="还没有成员" description="邀请同行人加入后可共同记账。" />
        ) : (
          <ul className="app-list">
            {members.map((member) => (
              <li className="app-list__item" key={member.id}>
                <div className="app-list__main">
                  <div className="app-list__title">{member.display_name}</div>
                  <div className="app-muted">
                    {ROLE_LABELS[member.role] ?? member.role} · 加入于{' '}
                    {formatDate(member.joined_at.slice(0, 10))}
                  </div>
                </div>
                <span className="app-muted">{member.status === 'active' ? '在队' : '已退出'}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="app-card">
        <h2 className="app-card__title">分享链接</h2>
        <p className="app-muted">
          分享页是只读的：不显示记账 Tab，也不提供再次分享的入口。
        </p>
        <button
          type="button"
          className="app-button"
          style={{ marginTop: 10 }}
          disabled={creating}
          onClick={() => void handleCreateShare()}
        >
          {creating ? '生成中…' : '生成只读分享链接'}
        </button>
        {shareUrl ? (
          <p className="app-muted" style={{ marginTop: 8, wordBreak: 'break-all' }}>
            {shareUrl}
          </p>
        ) : null}
        {error ? (
          <p className="app-muted" style={{ marginTop: 8, color: '#b91c1c' }}>
            {error}
          </p>
        ) : null}
      </div>
    </>
  );
}
