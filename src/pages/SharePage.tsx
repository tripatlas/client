/**
 * 分享只读页（`/s/:token`）。
 * ---------------------------------------------------------------
 * 规则（与平台仓的 Web 端一致）：
 * - 匿名访问（不登录）；
 * - **无「记账」Tab、无分享按钮**；
 * - 只展示行程内容与（可选的）预算估算 —— 预算必须标注「非实际支出」。
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams, useSearchParams } from 'react-router-dom';
import { formatYuan } from '@tripatlas/shared/money';

import { AppShell } from '../components/AppShell';
import { TripHtmlView } from '../components/TripHtmlView';
import { getRepository } from '../data/repository';

/** 分享页。 */
export function SharePage(): JSX.Element {
  const { token = '' } = useParams();
  const [searchParams] = useSearchParams();
  const repository = getRepository();

  const locked = searchParams.get('locked') === '1';
  const [password, setPassword] = useState('');
  const [unlocked, setUnlocked] = useState(!locked);

  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ['share', token, unlocked ? password : ''],
    queryFn: () => repository.getPublicShare(token, unlocked ? password : undefined),
    enabled: unlocked,
    retry: false,
  });

  if (!unlocked) {
    return (
      <AppShell title="需要访问密码">
        <div className="app-card">
          <p className="app-muted">这个分享链接受密码保护，请输入密码后查看。</p>
          <label className="app-field">
            <span className="app-field__label">访问密码</span>
            <input
              className="app-input"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="app-button app-button--block"
            onClick={() => setUnlocked(true)}
          >
            查看行程
          </button>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell title={data?.plan_public.name ?? '分享行程'}>
      {isPending ? <p className="app-muted">加载中…</p> : null}
      {isError ? (
        <div className="app-card app-error">
          <p>{(error as Error).message}</p>
          <button type="button" className="app-button" onClick={() => void refetch()}>
            重试
          </button>
        </div>
      ) : null}

      {data ? (
        <>
          <div className="app-card">
            <h2 className="app-card__title">{data.plan_public.name}</h2>
            <p className="app-muted">
              {data.plan_public.origin} → {data.plan_public.destinations.join(' · ')} ·{' '}
              {data.plan_public.days} 天 {data.plan_public.nights} 晚
            </p>
            <p className="app-muted">只读分享 · 不含记账信息</p>
          </div>

          {data.public_meta.include_budget && data.budget_items.length > 0 ? (
            <div className="app-card">
              <h2 className="app-card__title">预算估算</h2>
              <p className="app-muted">以下为预算估算，**非实际支出**。</p>
              <ul className="app-list">
                {data.budget_items.slice(0, 12).map((item, index) => (
                  <li className="app-list__item" key={`${item.item}-${index}`}>
                    <div className="app-list__main">
                      <div className="app-list__title">{item.item}</div>
                      <div className="app-muted">
                        第 {item.day_no} 天 · {item.category}
                      </div>
                    </div>
                    <span>
                      {formatYuan(item.low)} – {formatYuan(item.high)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <TripHtmlView data={data.itinerary} />
        </>
      ) : null}
    </AppShell>
  );
}
