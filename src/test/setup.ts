/**
 * 测试全局准备。
 * ---------------------------------------------------------------
 * - `fake-indexeddb`：给 Dexie（IndexedDB）提供浏览器外实现；
 * - `@testing-library/react` 的自动清理。
 */
import 'fake-indexeddb/auto';

import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
});
