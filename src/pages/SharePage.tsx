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
import {
  normalizeServerUrl,
  setRemoteConnection,
} from '../config/connection';
import { getRepository, resetRepository } from '../data/repository';
import { queryClient } from '../state/queryClient';
import { useConnection } from '../state/useConnection';

/** 分享页。 */
export function SharePage(): JSX.Element {
  const { token = '' } = useParams();
  const [searchParams] = useSearchParams();
  const connection = useConnection();
  const repository = getRepository();

  const locked = searchParams.get('locked') === '1';
  const [password, setPassword] = useState('');
  const [unlocked, setUnlocked] = useState(!locked);
  const [serverUrl, setServerUrl] = useState(connection.base_url);
  const [connectError, setConnectError] = useState<string | null>(null);

  /**
   * 分享链接可能来自某个服务端，而本机还没连过它。
   *
   * 【为什么需要这一步】地址改为运行时输入后，一个**全新安装**的客户端默认
   * 是本地模式；此时点开别人发来的分享链接，本地库里当然找不到这个 token。
   * 让用户就地填服务端地址，比报「分享链接不存在」有用得多。
   */
  const handleConnect = (): void => {
    setConnectError(null);
    const checked = normalizeServerUrl(serverUrl);
    if (!checked.ok) {
      setConnectError(checked.error);
      return;
    }
    setRemoteConnection(checked.url);
    resetRepository();
    // 清掉本地模式下「找不到分享」的失败结果，让查询按新数据源重跑
    queryClient.clear();
  };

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
        connection.mode === 'local' ? (
          <div className="app-card">
            <h2 className="app-card__title">这条分享链接来自服务端</h2>
            <p className="app-muted">
              当前是本地模式（数据只存在这台设备上）。填写分享链接所属的服务端地址即可查看。
            </p>
            <label className="app-field">
              <span className="app-field__label">服务端地址</span>
              <input
                className="app-input"
                type="url"
                inputMode="url"
                autoComplete="url"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="192.168.1.10:8080"
                value={serverUrl}
                onChange={(event) => setServerUrl(event.target.value)}
              />
            </label>
            {connectError ? (
              <p className="app-muted" style={{ color: '#b91c1c' }} role="alert">
                {connectError}
              </p>
            ) : null}
            <button type="button" className="app-button app-button--block" onClick={handleConnect}>
              连接并查看
            </button>
          </div>
        ) : (
          <div className="app-card app-error">
            <p>{(error as Error).message}</p>
            <button type="button" className="app-button" onClick={() => void refetch()}>
              重试
            </button>
          </div>
        )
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
