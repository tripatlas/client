/**
 * 测试全局准备。
 * ---------------------------------------------------------------
 * - `fake-indexeddb`：给 Dexie（IndexedDB）提供浏览器外实现；
 * - `@testing-library/react` 的自动清理。
 */
import 'fake-indexeddb/auto';

import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

/**
 * Node 24 + jsdom 环境兼容补丁（vitest#8374）：
 * vitest 2 的 jsdom 环境会用 jsdom 的 AbortController/AbortSignal 覆盖全局，
 * 而 Request/fetch 仍是 Node(undici) 的实现；undici 校验 signal 的 realm，
 * 于是 react-router 数据路由在 `new Request(url, {signal})` 时抛
 * "Expected signal to be an instance of AbortSignal"（Node 22 的 CI 不受影响）。
 * 这里在 Request 构造时丢弃跨 realm 的 signal（Request 仅用它监听中止，
 * 测试中导航中止不依赖该传播）；vitest 升级到 v4 后此补丁可删除。
 */
const NodeRequest = globalThis.Request as typeof Request;
class RealmSafeRequest extends NodeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(input, init ? { ...init, signal: undefined } : init);
  }
}
globalThis.Request = RealmSafeRequest;

afterEach(() => {
  cleanup();
});
