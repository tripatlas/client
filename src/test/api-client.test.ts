/**
 * API 客户端测试。
 * ---------------------------------------------------------------
 * 重点验证「地址不硬编码」与错误模型：
 * - base URL 只来自 `VITE_API_BASE_URL`；
 * - 留空 → 本地模式，不发请求；
 * - 非 2xx / 网络失败 / 超时 → 统一 `ApiError`。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiClient, ApiError } from '../api/client';
import { assertApiBaseUrl } from '../config/apiBaseUrl';
import { getApiBaseUrl, getRuntimeMode, isRemoteMode } from '../config/env';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('环境变量入口', () => {
  it('留空 → 本地模式', () => {
    vi.stubEnv('VITE_API_BASE_URL', '');
    expect(getApiBaseUrl()).toBe('');
    expect(isRemoteMode()).toBe(false);
    expect(getRuntimeMode()).toBe('local');
  });

  it('配置后 → 远端模式（地址完全来自环境变量）', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8080');
    expect(getApiBaseUrl()).toBe('http://localhost:8080');
    expect(getRuntimeMode()).toBe('remote');
  });

  it('首尾空白会被裁掉', () => {
    vi.stubEnv('VITE_API_BASE_URL', '  http://localhost:8080  ');
    expect(getApiBaseUrl()).toBe('http://localhost:8080');
  });
});

describe('生产 URL 校验（防误发）', () => {
  it('留空合法', () => {
    expect(() => assertApiBaseUrl('', true)).not.toThrow();
    expect(() => assertApiBaseUrl(undefined, true)).not.toThrow();
  });

  it('https 合法', () => {
    expect(() => assertApiBaseUrl('https://api.tripatlas.dev', true)).not.toThrow();
  });

  it('http + 本机地址合法', () => {
    expect(() => assertApiBaseUrl('http://localhost:8080', true)).not.toThrow();
    expect(() => assertApiBaseUrl('http://127.0.0.1:8080', true)).not.toThrow();
  });

  it('http + 非本机地址在构建期直接失败', () => {
    expect(() => assertApiBaseUrl('http://api.example.com', true)).toThrow(/拒绝使用非安全 API 地址/);
  });

  it('非法 URL 直接失败', () => {
    expect(() => assertApiBaseUrl('not-a-url', true)).toThrow(/不是合法 URL/);
  });
});

describe('ApiClient', () => {
  it('未配置 base URL 时不发请求，直接抛本地模式错误', async () => {
    vi.stubEnv('VITE_API_BASE_URL', '');
    const fetchImpl = vi.fn();
    const client = new ApiClient({ fetchImpl: fetchImpl as unknown as typeof fetch });

    expect(client.isConfigured).toBe(false);
    await expect(client.listPlans()).rejects.toBeInstanceOf(ApiError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('base URL 来自环境变量并正确拼接路径', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8080');
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify([{ id: 'p1', name: '计划' }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const client = new ApiClient({ fetchImpl: fetchImpl as unknown as typeof fetch });

    const plans = await client.listPlans();

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://localhost:8080/api/plans');
    expect(init.method).toBe('GET');
    expect(plans).toEqual([{ id: 'p1', name: '计划' }]);
  });

  it('带令牌时注入 Authorization 头', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8080');
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    const client = new ApiClient({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      getToken: () => 'token-123',
    });

    await client.getMe();

    const [, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer token-123');
  });

  it('匿名接口不携带令牌（分享页）', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8080');
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    const client = new ApiClient({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      getToken: () => 'token-123',
    });

    await client.getPublicShare('abc');

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://localhost:8080/api/public/plans/abc');
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('非 2xx → ApiError（带状态码与业务错误码）', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8080');
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ code: 'FORBIDDEN', message: '无权访问' }), { status: 403 }),
    );
    const client = new ApiClient({ fetchImpl: fetchImpl as unknown as typeof fetch });

    await expect(client.listPlans()).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
      message: '无权访问',
    });
  });

  it('网络失败 → ApiError（status = 0，isNetworkError）', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8080');
    const fetchImpl = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    const client = new ApiClient({ fetchImpl: fetchImpl as unknown as typeof fetch });

    try {
      await client.listPlans();
      expect.unreachable('应当抛出 ApiError');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).isNetworkError).toBe(true);
      expect((error as ApiError).code).toBe('NETWORK_ERROR');
    }
  });

  it('超时 → ApiError（code = TIMEOUT）', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8080');
    const fetchImpl = vi.fn().mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    );
    const client = new ApiClient({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      timeoutMs: 10,
    });

    await expect(client.listPlans()).rejects.toMatchObject({ code: 'TIMEOUT' });
  });

  it('登录走 POST /api/auth/login', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8080');
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ token: 't', user: { id: 'u', display_name: '我' } }), {
        status: 200,
      }),
    );
    const client = new ApiClient({ fetchImpl: fetchImpl as unknown as typeof fetch });

    const session = await client.login('a@b.com', 'secret');

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://localhost:8080/api/auth/login');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ email: 'a@b.com', password: 'secret' });
    expect(session.token).toBe('t');
  });
});
