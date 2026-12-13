/**
 * 运行时连接配置测试。
 * ---------------------------------------------------------------
 * 这些用例覆盖「地址输入」这条最容易出错、也最影响可用性的路径：
 * 自动补协议、去尾斜杠、拒绝危险形态、明文告警、持久化与订阅。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CONNECTION_STORAGE_KEY,
  getApiBaseUrl,
  getConnection,
  getConnectionRevision,
  getConnectionScope,
  normalizeServerUrl,
  resetConnectionForTests,
  setLocalConnection,
  setRemoteConnection,
  subscribeConnection,
} from '../config/connection';
import { storage } from '../platform/storage';

function resetConnection(): void {
  storage.removeItem(CONNECTION_STORAGE_KEY);
  resetConnectionForTests();
}

beforeEach(resetConnection);
afterEach(resetConnection);

describe('服务端地址校验 / 归一化', () => {
  it('省略协议时补 http://', () => {
    const result = normalizeServerUrl('192.168.1.10:8080');
    expect(result).toEqual({ ok: true, url: 'http://192.168.1.10:8080', warning: null });
  });

  it('localhost 视为本机，不告警', () => {
    const result = normalizeServerUrl('localhost:8080');
    expect(result.ok && result.url).toBe('http://localhost:8080');
    expect(result.ok && result.warning).toBeNull();
  });

  it('去掉尾部斜杠', () => {
    const result = normalizeServerUrl('https://api.example.com/');
    expect(result.ok && result.url).toBe('https://api.example.com');
  });

  it('保留反向代理子路径', () => {
    const result = normalizeServerUrl('https://example.com/tripatlas/');
    expect(result.ok && result.url).toBe('https://example.com/tripatlas');
  });

  it('剥掉用户误粘的 /api 后缀（否则会拼成 /api/api/...）', () => {
    const withApi = normalizeServerUrl('https://example.com/api');
    expect(withApi.ok && withApi.url).toBe('https://example.com');

    const withApiSlash = normalizeServerUrl('https://example.com/api/');
    expect(withApiSlash.ok && withApiSlash.url).toBe('https://example.com');
  });

  it('公网 http 允许但告警（提示明文传输风险并建议 https，不限定局域网）', () => {
    const result = normalizeServerUrl('http://api.example.com');
    expect(result.ok).toBe(true);
    expect(result.ok && result.warning).toMatch(/明文/);
    expect(result.ok && result.warning).toMatch(/https/);
    expect(result.ok && result.warning).not.toMatch(/局域网/);
  });

  it('内网 http 不告警', () => {
    for (const host of ['10.1.2.3:8080', '172.20.0.5:8080', '192.168.0.9:8080']) {
      const result = normalizeServerUrl(host);
      expect(result.ok).toBe(true);
      expect(result.ok && result.warning).toBeNull();
    }
  });

  it('空输入报错', () => {
    expect(normalizeServerUrl('   ')).toEqual({
      ok: false,
      error: '请输入服务端地址，例如 192.168.1.10:8080',
    });
  });

  it('含空格报错', () => {
    expect(normalizeServerUrl('http://a b.com').ok).toBe(false);
  });

  it('拒绝非 http(s) 协议', () => {
    const result = normalizeServerUrl('ftp://files.example.com');
    expect(result).toEqual({ ok: false, error: '只支持 http:// 或 https:// 开头的地址' });
  });

  it('拒绝把账号密码塞进地址', () => {
    expect(normalizeServerUrl('http://user:pass@example.com').ok).toBe(false);
  });

  it('拒绝带 query / hash 的地址', () => {
    expect(normalizeServerUrl('https://example.com/?a=1').ok).toBe(false);
    expect(normalizeServerUrl('https://example.com/#x').ok).toBe(false);
  });
});

describe('持久化与订阅', () => {
  it('连接后写入存储，重建缓存仍能读回', () => {
    setRemoteConnection('192.168.1.10:8080');
    expect(getApiBaseUrl()).toBe('http://192.168.1.10:8080');

    // 模拟冷启动：丢掉进程内缓存后重新从存储读
    resetConnectionForTests();
    expect(getConnection()).toMatchObject({
      mode: 'remote',
      base_url: 'http://192.168.1.10:8080',
    });
  });

  it('存储被改坏 → 退回本地模式（不拿半截地址发请求）', () => {
    storage.setItem(CONNECTION_STORAGE_KEY, '{"mode":"remote","base_url":"not a url"}');
    resetConnectionForTests();
    expect(getConnection().mode).toBe('local');
    expect(getApiBaseUrl()).toBe('');
  });

  it('订阅方在连接变化时被通知', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeConnection(listener);

    setRemoteConnection('https://api.example.com');
    setLocalConnection();
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    setRemoteConnection('https://api.example.com');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('版本号随变更递增（仓储单例据此重建）', () => {
    const before = getConnectionRevision();
    setRemoteConnection('https://api.example.com');
    expect(getConnectionRevision()).toBe(before + 1);
  });

  it('非法地址不会落盘', () => {
    expect(() => setRemoteConnection('ftp://x')).toThrow(/只支持/);
    expect(getConnection().mode).toBe('local');
  });
});

describe('连接作用域（同步游标分区）', () => {
  it('本地模式为 local', () => {
    expect(getConnectionScope()).toBe('local');
  });

  it('远端模式带上主机名（换服务端不会串游标）', () => {
    setRemoteConnection('https://api.example.com');
    expect(getConnectionScope()).toBe('api.example.com');
  });
});
