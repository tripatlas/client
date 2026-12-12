/**
 * API 客户端测试。
 * ---------------------------------------------------------------
 * 重点验证「地址不硬编码」与错误模型：
 * - base URL 来自**运行时连接配置**（登录页输入），不是构建期环境变量；
 * - 未连接服务端 → 本地模式，不发请求；
 * - 换了连接后，已构造的客户端会跟着换地址（不需要重建）；
 * - 非 2xx / 网络失败 / 超时 → 统一 `ApiError`。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiClient, ApiError } from '../api/client';
import {
  CONNECTION_STORAGE_KEY,
  getApiBaseUrl,
  getRuntimeMode,
  isRemoteMode,
  resetConnectionForTests,
  setLocalConnection,
  setRemoteConnection,
} from '../config/connection';
import { storage } from '../platform/storage';

/** 清掉连接配置（每个用例从「未连接」开始）。 */
function resetConnection(): void {
  storage.removeItem(CONNECTION_STORAGE_KEY);
  resetConnectionForTests();
}

beforeEach(resetConnection);
afterEach(resetConnection);

describe('连接配置（运行时）', () => {
  it('默认未连接 → 本地模式', () => {
    expect(getApiBaseUrl()).toBe('');
    expect(isRemoteMode()).toBe(false);
    expect(getRuntimeMode()).toBe('local');
  });

  it('连接服务端后 → 远端模式', () => {
    setRemoteConnection('http://localhost:8080');
    expect(getApiBaseUrl()).toBe('http://localhost:8080');
    expect(getRuntimeMode()).toBe('remote');
  });

  it('退回本地模式会清空地址', () => {
    setRemoteConnection('https://api.example.com');
    setLocalConnection();
    expect(getApiBaseUrl()).toBe('');
    expect(getRuntimeMode()).toBe('local');
  });
});

describe('ApiClient', () => {
  it('未连接服务端时不发请求，直接抛本地模式错误', async () => {
    const fetchImpl = vi.fn();
    const client = new ApiClient({ fetchImpl: fetchImpl as unknown as typeof fetch });

    expect(client.isConfigured).toBe(false);
    await expect(client.listPlans()).rejects.toMatchObject({ code: 'LOCAL_MODE' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('base URL 来自连接配置并正确拼接路径', async () => {
    setRemoteConnection('http://localhost:8080');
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

  it('换服务端后，已构造的客户端立刻指向新地址', async () => {
    setRemoteConnection('http://localhost:8080');
    const fetchImpl = vi.fn().mockResolvedValue(new Response('[]', { status: 200 }));
    const client = new ApiClient({ fetchImpl: fetchImpl as unknown as typeof fetch });

    setRemoteConnection('https://api.example.com');
    await client.listPlans();

    const [url] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.example.com/api/plans');
  });

  it('显式 baseUrl 优先于连接配置（登录前的一次性探测）', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    const client = new ApiClient({
      baseUrl: 'http://192.168.1.10:8080',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await client.health();

    const [url] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://192.168.1.10:8080/api/health');
  });

  it('带令牌时注入 Authorization 头', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    const client = new ApiClient({
      baseUrl: 'http://localhost:8080',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      getToken: () => 'token-123',
    });

    await client.getMe();

    const [, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer token-123');
  });

  it('匿名接口不携带令牌（分享页）', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    const client = new ApiClient({
      baseUrl: 'http://localhost:8080',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      getToken: () => 'token-123',
    });

    await client.getPublicShare('abc');

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://localhost:8080/api/public/plans/abc');
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('非 2xx → ApiError（带状态码与业务错误码）', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ code: 'FORBIDDEN', message: '无权访问' }), { status: 403 }),
    );
    const client = new ApiClient({
      baseUrl: 'http://localhost:8080',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(client.listPlans()).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
      message: '无权访问',
    });
  });

  it('网络失败 → ApiError（status = 0，isNetworkError）', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    const client = new ApiClient({
      baseUrl: 'http://localhost:8080',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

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
      baseUrl: 'http://localhost:8080',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      timeoutMs: 10,
    });

    await expect(client.listPlans()).rejects.toMatchObject({ code: 'TIMEOUT' });
  });

  it('登录走 POST /api/auth/login', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ token: 't', user: { id: 'u', display_name: '我' } }), {
        status: 200,
      }),
    );
    const client = new ApiClient({
      baseUrl: 'http://localhost:8080',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const session = await client.login('a@b.com', 'secret');

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://localhost:8080/api/auth/login');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ email: 'a@b.com', password: 'secret' });
    expect(session.token).toBe('t');
  });
});
