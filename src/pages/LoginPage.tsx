/**
 * 登录页。
 * ---------------------------------------------------------------
 * MVP 鉴权：邮箱 + 密码。
 * 远端模式 → 调用平台仓的 `/api/auth/login`；
 * 本地模式 → 本地演示登录（不校验后端，凭据仅用于进入 App）。
 */
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';

import { AppShell } from '../components/AppShell';
import { getRuntimeMode } from '../config/env';
import { getRepository } from '../data/repository';
import { useSessionStore } from '../state/sessionStore';

/** 登录页。 */
export function LoginPage(): JSX.Element {
  const navigate = useNavigate();
  const signIn = useSessionStore((state) => state.signIn);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const mode = getRuntimeMode();

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const session = await getRepository().login(email.trim(), password);
      signIn(session.token, session.user);
      navigate('/plans', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell title="登录 TripAtlas">
      <div className="app-card">
        <form onSubmit={handleSubmit} noValidate>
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
          <button className="app-button app-button--block" type="submit" disabled={submitting}>
            {submitting ? '登录中…' : '登录'}
          </button>
        </form>
      </div>

      <div className="app-card">
        <h2 className="app-card__title">当前运行模式</h2>
        <p className="app-muted">
          {mode === 'remote'
            ? '远端模式：已配置 VITE_API_BASE_URL，登录与数据均来自平台仓的服务端。'
            : '本地模式：未配置 VITE_API_BASE_URL，数据保存在设备本地（Dexie），可离线使用。'}
        </p>
      </div>
    </AppShell>
  );
}
