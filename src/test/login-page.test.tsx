/**
 * 登录页测试。
 * ---------------------------------------------------------------
 * 登录页是「数据源」的唯一入口，两条路径都必须可用：
 * - **跳过，本地使用**：不需要账号密码，直接进入本地模式；
 * - **连接服务端**：地址 + 账号登录成功后才把地址落盘。
 *
 * 还要验证「地址填错不会污染配置」：失败时不写存储。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';

import { CONNECTION_STORAGE_KEY, getConnection, resetConnectionForTests } from '../config/connection';
import { LoginPage } from '../pages/LoginPage';
import { storage } from '../platform/storage';
import { resetRepository } from '../data/repository';
import { useSessionStore } from '../state/sessionStore';

/** 建一个只含登录页与落地页的迷你路由。 */
function renderLogin(): ReturnType<typeof createMemoryRouter> {
  const router = createMemoryRouter(
    [
      { path: '/login', element: <LoginPage /> },
      { path: '/plans', element: <div>plans-page</div> },
    ],
    { initialEntries: ['/login'] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => {
  storage.removeItem(CONNECTION_STORAGE_KEY);
  resetConnectionForTests();
  resetRepository();
  useSessionStore.setState({ token: null, user: null });
});

afterEach(() => {
  vi.unstubAllGlobals();
  storage.removeItem(CONNECTION_STORAGE_KEY);
  resetConnectionForTests();
  useSessionStore.setState({ token: null, user: null });
});

describe('登录页', () => {
  it('跳过 → 本地模式，无需账号密码', async () => {
    const router = renderLogin();

    fireEvent.click(screen.getByText('跳过，本地使用'));

    await waitFor(() => expect(router.state.location.pathname).toBe('/plans'));
    const session = useSessionStore.getState();
    expect(session.token).toMatch(/^local-session:/);
    expect(session.user?.id).toBe('local-user-owner');
    expect(getConnection().mode).toBe('local');
  });

  it('地址为空时提交不会发请求，也不落盘', async () => {
    const fetchImpl = vi.fn();
    vi.stubGlobal('fetch', fetchImpl);
    renderLogin();

    fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: 'a@b.com' } });
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'secret1' } });
    fireEvent.click(screen.getByRole('button', { name: '登录' }));

    await screen.findByRole('alert');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(getConnection().mode).toBe('local');
  });

  it('登录成功后保存归一化地址并进入 App', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ token: 'server-token', user: { id: 'u1', display_name: '我' } }), {
        status: 200,
      }),
    );
    vi.stubGlobal('fetch', fetchImpl);
    const router = renderLogin();

    fireEvent.change(screen.getByLabelText('服务端地址'), { target: { value: '192.168.1.10:8080' } });
    fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: 'a@b.com' } });
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'secret1' } });
    fireEvent.click(screen.getByRole('button', { name: '登录' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/plans'));
    expect(useSessionStore.getState().token).toBe('server-token');
    expect(getConnection()).toMatchObject({
      mode: 'remote',
      base_url: 'http://192.168.1.10:8080',
    });
    // 登录请求打的就是用户输入的地址
    const [url] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://192.168.1.10:8080/api/auth/login');
  });

  it('登录失败不落盘（打错的地址不会被记住）', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    vi.stubGlobal('fetch', fetchImpl);
    const router = renderLogin();

    fireEvent.change(screen.getByLabelText('服务端地址'), { target: { value: '192.168.1.10:8080' } });
    fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: 'a@b.com' } });
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'secret1' } });
    fireEvent.click(screen.getByRole('button', { name: '登录' }));

    await screen.findByRole('alert');
    expect(router.state.location.pathname).toBe('/login');
    expect(getConnection().mode).toBe('local');
    expect(useSessionStore.getState().token).toBeNull();
  });

  it('网络错误提示只给通用排查项，不暗示只能局域网使用', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    vi.stubGlobal('fetch', fetchImpl);
    renderLogin();

    fireEvent.change(screen.getByLabelText('服务端地址'), {
      target: { value: '192.168.1.10:8080' },
    });
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('无法连接 http://192.168.1.10:8080');
    expect(alert.textContent).toContain('请确认地址与端口是否正确、服务端是否已启动');
    expect(alert.textContent).not.toContain('局域网');
  });

  it('公网 http 的测试连接失败时同样给出 https 安全提示', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    vi.stubGlobal('fetch', fetchImpl);
    renderLogin();

    fireEvent.change(screen.getByLabelText('服务端地址'), {
      target: { value: 'http://tripatlas.dzv5.top:18443' },
    });
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }));

    await screen.findByRole('alert');
    expect(screen.getByText(/账号密码与账单数据会在网络中明文传输/)).toBeTruthy();
    expect(screen.getByText(/公网使用建议改用 https/)).toBeTruthy();
  });

  it('公网 http「测试连接成功」后仍保留 https 安全提示（成功提示不得覆盖风险提醒）', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, version: '1.2.3' }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchImpl);
    renderLogin();

    fireEvent.change(screen.getByLabelText('服务端地址'), {
      target: { value: 'http://tripatlas.dzv5.top:18443' },
    });
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }));

    await screen.findByText(/连接成功/);
    // 连接成功恰恰是用户即将输入账密的时刻，风险提醒不能被"连接成功"覆盖掉。
    expect(screen.getByText(/账号密码与账单数据会在网络中明文传输/)).toBeTruthy();
    expect(screen.getByText(/公网使用建议改用 https/)).toBeTruthy();
  });
});

describe('登录页的注册入口', () => {
  it('注册成功后保存地址并进入 App', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ token: 'register-token', user: { id: 'u2', display_name: '新同事' } }), {
        status: 201,
      }),
    );
    vi.stubGlobal('fetch', fetchImpl);
    const router = renderLogin();

    fireEvent.click(screen.getByRole('tab', { name: '注册' }));
    fireEvent.change(screen.getByLabelText('服务端地址'), { target: { value: '192.168.1.10:8080' } });
    fireEvent.change(screen.getByLabelText('昵称'), { target: { value: '新同事' } });
    fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: 'new@b.com' } });
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'password-123' } });
    fireEvent.change(screen.getByLabelText('确认密码'), { target: { value: 'password-123' } });
    fireEvent.click(screen.getByRole('button', { name: '注册并登录' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/plans'));
    expect(useSessionStore.getState().token).toBe('register-token');
    expect(getConnection()).toMatchObject({ mode: 'remote', base_url: 'http://192.168.1.10:8080' });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://192.168.1.10:8080/api/auth/register');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toMatchObject({
      email: 'new@b.com',
      display_name: '新同事',
    });
  });

  it('两次密码不一致时不发请求，并给出提示', async () => {
    const fetchImpl = vi.fn();
    vi.stubGlobal('fetch', fetchImpl);
    const router = renderLogin();

    fireEvent.click(screen.getByRole('tab', { name: '注册' }));
    fireEvent.change(screen.getByLabelText('服务端地址'), { target: { value: '192.168.1.10:8080' } });
    fireEvent.change(screen.getByLabelText('昵称'), { target: { value: '手滑' } });
    fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: 'typo@b.com' } });
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'password-123' } });
    fireEvent.change(screen.getByLabelText('确认密码'), { target: { value: 'password-456' } });
    fireEvent.click(screen.getByRole('button', { name: '注册并登录' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('两次输入的密码不一致');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe('/login');
  });
});
