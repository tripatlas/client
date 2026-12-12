/**
 * 登录页（**连接方式的唯一入口**）。
 * ---------------------------------------------------------------
 * 两条路径，二选一：
 *
 * | 路径 | 需要什么 | 数据在哪 |
 * |---|---|---|
 * | 连接服务端 | 服务端地址 + 邮箱密码 | 平台仓的数据库（多人共享） |
 * | 跳过，本地使用 | **什么都不需要** | 本机 Dexie（IndexedDB），离线可用 |
 *
 * 【为什么地址放在登录页】服务端地址是运行时输入（`VITE_API_BASE_URL` 已移除）：
 * 一个安装包既能连自建 / 局域网，也能连云端，用户换服务端不必重新打包。
 *
 * 【为什么先登录成功再落盘地址】地址填错是常见操作。若先保存再登录，
 * 一个打错的地址会被记住并反复重试；因此这里用**一次性的** `ApiClient`
 * 直接拿输入值去登录，成功了才 `setRemoteConnection()` 落盘。
 */
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';

import { ApiClient, ApiError } from '../api/client';
import { AppShell } from '../components/AppShell';
import { normalizeServerUrl, setLocalConnection, setRemoteConnection } from '../config/connection';
import { createLocalSession, resetRepository } from '../data/repository';
import { queryClient } from '../state/queryClient';
import { useSessionStore } from '../state/sessionStore';
import { useConnection } from '../state/useConnection';

/**
 * 把登录失败翻译成用户能照做的提示。
 *
 * @param error 捕获到的异常
 * @param baseUrl 用户输入的地址（用于提示里回显）
 * @returns 提示文案
 */
function describeLoginError(error: unknown, baseUrl: string): string {
  if (error instanceof ApiError) {
    if (error.isNetworkError) {
      return `无法连接 ${baseUrl}。请确认地址与端口是否正确、服务端是否已启动（真机需与服务器在同一局域网）。`;
    }
    if (error.isUnauthorized) return '邮箱或密码不正确';
    if (error.status === 404) {
      return `${baseUrl} 上没有找到 TripAtlas 接口（404），请确认地址与端口是否正确。`;
    }
    return error.message;
  }
  return error instanceof Error ? error.message : '登录失败';
}

/** 登录页。 */
export function LoginPage(): JSX.Element {
  const navigate = useNavigate();
  const signIn = useSessionStore((state) => state.signIn);
  const connection = useConnection();

  const [serverUrl, setServerUrl] = useState(connection.base_url);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [busy, setBusy] = useState<'remote' | null>(null);
  const [probing, setProbing] = useState(false);

  /**
   * 切换数据源后必须清掉查询缓存：否则上一个数据源的计划 / 账单
   * 会在新页面里短暂可见（跨账号串号）。
   */
  const enterApp = (): void => {
    resetRepository();
    queryClient.clear();
    navigate('/plans', { replace: true });
  };

  const handleRemoteLogin = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    setHint(null);

    const checked = normalizeServerUrl(serverUrl);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    if (checked.warning) setHint(checked.warning);
    if (!email.trim()) {
      setError('请输入邮箱');
      return;
    }
    if (password.length < 6) {
      setError('密码至少 6 位');
      return;
    }

    setBusy('remote');
    try {
      // 一次性客户端：用「输入值」而不是「已保存值」去登录
      const client = new ApiClient({ baseUrl: checked.url });
      const session = await client.login(email.trim(), password);
      setRemoteConnection(checked.url);
      signIn(session.token, session.user);
      enterApp();
    } catch (err) {
      setError(describeLoginError(err, checked.url));
    } finally {
      setBusy(null);
    }
  };

  /** 测试连接：只打健康检查，不登录、不落盘。 */
  const handleProbe = async (): Promise<void> => {
    setError(null);
    setHint(null);
    const checked = normalizeServerUrl(serverUrl);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setProbing(true);
    try {
      const health = await new ApiClient({ baseUrl: checked.url }).health();
      setHint(
        health?.version
          ? `连接成功：${checked.url}（服务端版本 ${health.version}）`
          : `连接成功：${checked.url}`,
      );
    } catch (err) {
      setError(describeLoginError(err, checked.url));
    } finally {
      setProbing(false);
    }
  };

  const handleLocal = (): void => {
    setError(null);
    setLocalConnection();
    const session = createLocalSession();
    signIn(session.token, session.user);
    enterApp();
  };

  const connected = connection.mode === 'remote';

  return (
    <AppShell title="登录 TripAtlas">
      {connected ? (
        <div className="app-card">
          <h2 className="app-card__title">当前已连接</h2>
          <p className="app-muted" style={{ wordBreak: 'break-all' }}>
            {connection.base_url}
          </p>
          <button className="app-button app-button--ghost app-button--block" type="button" onClick={handleLocal}>
            断开并改用本地模式
          </button>
        </div>
      ) : null}

      <div className="app-card">
        <h2 className="app-card__title">连接服务端</h2>
        <p className="app-muted">
          填入服务端地址后用邮箱密码登录。地址保存在本机，换服务端不需要重新安装。
        </p>
        <form onSubmit={handleRemoteLogin} noValidate>
          <label className="app-field">
            <span className="app-field__label">服务端地址</span>
            <input
              className="app-input"
              type="url"
              name="server"
              inputMode="url"
              autoComplete="url"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="192.168.1.10:8080"
              value={serverUrl}
              onChange={(event) => setServerUrl(event.target.value)}
            />
          </label>
          <button
            className="app-button app-button--ghost app-button--block"
            type="button"
            onClick={() => {
              void handleProbe();
            }}
            disabled={probing || busy !== null}
          >
            {probing ? '测试中…' : '测试连接'}
          </button>

          <label className="app-field">
            <span className="app-field__label">邮箱</span>
            <input
              className="app-input"
              type="email"
              name="email"
              autoComplete="username"
              inputMode="email"
              placeholder="you@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          <label className="app-field">
            <span className="app-field__label">密码</span>
            <input
              className="app-input"
              type="password"
              name="password"
              autoComplete="current-password"
              placeholder="至少 6 位"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </label>

          {error ? (
            <p className="app-muted" style={{ color: '#b91c1c' }} role="alert">
              {error}
            </p>
          ) : null}
          {hint ? <p className="app-muted">{hint}</p> : null}

          <button className="app-button app-button--block" type="submit" disabled={busy !== null}>
            {busy === 'remote' ? '登录中…' : '登录'}
          </button>
        </form>
      </div>

      <div className="app-card">
        <h2 className="app-card__title">只想先记着？</h2>
        <p className="app-muted">
          本地模式：数据只存在这台设备上，<strong>不需要账号</strong>，断网也能用。
          之后在登录页连上服务端并登录，可以把本地账单合并过去。
        </p>
        <button
          className="app-button app-button--block"
          type="button"
          onClick={handleLocal}
          disabled={busy !== null}
        >
          {busy === 'remote' ? '进入中…' : '跳过，本地使用'}
        </button>
      </div>
    </AppShell>
  );
}
