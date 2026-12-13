/**
 * 登录 / 注册页（**连接方式的唯一入口**）。
 * ---------------------------------------------------------------
 * 两条路径，二选一：
 *
 * | 路径 | 需要什么 | 数据在哪 |
 * |---|---|---|
 * | 连接服务端 | 服务端地址 + 邮箱密码（或注册新账号） | 平台仓的数据库（多人共享） |
 * | 跳过，本地使用 | **什么都不需要** | 本机 Dexie（IndexedDB），离线可用 |
 *
 * 【为什么地址放在登录页】服务端地址是运行时输入（`VITE_API_BASE_URL` 已移除）：
 * 一个安装包既能连自建 / 局域网，也能连云端，用户换服务端不必重新打包。
 *
 * 【为什么先登录成功再落盘地址】地址填错是常见操作。若先保存再登录，
 * 一个打错的地址会被记住并反复重试；因此这里用**一次性的** `ApiClient`
 * 直接拿输入值去登录 / 注册，成功了才 `setRemoteConnection()` 落盘。
 *
 * 【注册只在「连接服务端」下有意义】本地模式没有账号体系（数据只在这台设备上），
 * 因此不提供「本地注册」——避免让用户误以为本地账号能跨设备使用。
 */
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';

import { ApiClient, ApiError } from '../api/client';
import { AppShell } from '../components/AppShell';
import { ServerUrlInput } from '../components/ServerUrlInput';
import { normalizeServerUrl, setLocalConnection, setRemoteConnection } from '../config/connection';
import { createLocalSession, resetRepository } from '../data/repository';
import { queryClient } from '../state/queryClient';
import { useSessionStore } from '../state/sessionStore';
import { useConnection } from '../state/useConnection';

/** 表单形态：登录 or 注册。 */
type AuthMode = 'login' | 'register';

/**
 * 把登录 / 注册失败翻译成用户能照做的提示。
 *
 * @param error 捕获到的异常
 * @param baseUrl 用户输入的地址（用于提示里回显）
 * @returns 提示文案
 */
function describeLoginError(error: unknown, baseUrl: string): string {
  if (error instanceof ApiError) {
    if (error.isNetworkError) {
      return `无法连接 ${baseUrl}。请确认地址与端口是否正确、服务端是否已启动，以及当前设备能否访问该地址。`;
    }
    if (error.isUnauthorized) return '邮箱或密码不正确';
    if (error.status === 404) {
      return `${baseUrl} 上没有登录接口，请确认这是 TripAtlas 服务端地址。`;
    }
    return error.message;
  }
  return error instanceof Error ? error.message : '操作失败';
}

/** 登录页。 */
export function LoginPage(): JSX.Element {
  const navigate = useNavigate();
  const signIn = useSessionStore((state) => state.signIn);
  const connection = useConnection();

  const [serverUrl, setServerUrl] = useState(connection.base_url);
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  // 安全提示独立成状态：公网 http 的明文风险提醒不能被「连接成功」等操作结果覆盖。
  const [securityHint, setSecurityHint] = useState<string | null>(null);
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

  /** 切换登录 / 注册（清掉上一条错误，避免串提示）。 */
  const switchMode = (next: AuthMode): void => {
    setMode(next);
    setError(null);
    setHint(null);
    setSecurityHint(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    setHint(null);
    setSecurityHint(null);

    const checked = normalizeServerUrl(serverUrl);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    if (checked.warning) setSecurityHint(checked.warning);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError('请输入邮箱');
      return;
    }
    if (mode === 'register') {
      if (!displayName.trim()) {
        setError('请输入昵称');
        return;
      }
      if (password.length < 8) {
        setError('密码至少 8 位');
        return;
      }
      if (password !== confirmPassword) {
        setError('两次输入的密码不一致');
        return;
      }
    } else if (password.length < 6) {
      setError('密码至少 6 位');
      return;
    }

    setBusy('remote');
    try {
      // 一次性客户端：用「输入值」而不是「已保存值」去登录 / 注册
      const client = new ApiClient({ baseUrl: checked.url });
      const session =
        mode === 'register'
          ? await client.register({ email: trimmedEmail, password, display_name: displayName.trim() })
          : await client.login(trimmedEmail, password);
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
    setSecurityHint(null);
    const checked = normalizeServerUrl(serverUrl);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    // 安全提示同样覆盖「测试连接」：无论探测成功还是失败，公网 http 都提示改用 https。
    if (checked.warning) setSecurityHint(checked.warning);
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
  const registering = mode === 'register';

  return (
    <AppShell title={registering ? '注册 TripAtlas' : '登录 TripAtlas'}>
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
          填入服务端地址后{mode === 'register' ? '注册新账号' : '用邮箱密码登录'}。地址保存在本机，换服务端不需要重新安装。
        </p>

        {/* 登录 / 注册切换 */}
        <div className="app-tabs" role="tablist" aria-label="登录或注册">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={`app-tab${mode === 'login' ? ' app-tab--active' : ''}`}
            onClick={() => switchMode('login')}
          >
            登录
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            className={`app-tab${mode === 'register' ? ' app-tab--active' : ''}`}
            onClick={() => switchMode('register')}
          >
            注册
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate>
          <div className="app-field">
            <span className="app-field__label">服务端地址</span>
            <ServerUrlInput value={serverUrl} onChange={setServerUrl} />
          </div>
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

          {registering ? (
            <label className="app-field">
              <span className="app-field__label">昵称</span>
              <input
                className="app-input"
                type="text"
                name="display_name"
                autoComplete="nickname"
                placeholder="团队里显示的名字"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                required
              />
            </label>
          ) : null}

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
              autoComplete={registering ? 'new-password' : 'current-password'}
              placeholder={registering ? '至少 8 位' : '至少 6 位'}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </label>
          {registering ? (
            <label className="app-field">
              <span className="app-field__label">确认密码</span>
              <input
                className="app-input"
                type="password"
                name="confirm_password"
                autoComplete="new-password"
                placeholder="再输入一次"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
              />
            </label>
          ) : null}

          {error ? (
            <p className="app-muted" style={{ color: '#b91c1c' }} role="alert">
              {error}
            </p>
          ) : null}
          {hint ? <p className="app-muted">{hint}</p> : null}
          {securityHint ? <p className="app-muted">{securityHint}</p> : null}

          <button className="app-button app-button--block" type="submit" disabled={busy !== null}>
            {busy === 'remote' ? (registering ? '注册中…' : '登录中…') : registering ? '注册并登录' : '登录'}
          </button>
          {registering ? (
            <p className="app-muted" style={{ fontSize: 12 }}>
              新账号默认为普通用户；管理员权限只能由服务端授予（环境变量或平台治理页）。
            </p>
          ) : null}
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
