/**
 * Vitest 配置（客户端）。
 * ---------------------------------------------------------------
 * 测试范围：
 * - `src/test/**`：跨仓视觉一致性门禁、API 客户端、本地降级、路由表；
 * - 环境 `jsdom`（需要 DOM：渲染器产物挂载 / localStorage / Dexie 降级）。
 */
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    environment: 'jsdom',
    globals: false,
    setupFiles: ['./src/test/setup.ts'],
    restoreMocks: true,
    /**
     * 串行执行测试文件。
     *
     * 原因：Vitest 会把 `web` 变换后的模块写到临时目录（`<tmp>/web/<sha1>`）。
     * 多个 worker 并发转换**同一个模块**时会写到同一个临时文件，
     * 在 Windows 上偶发 `EPERM: operation not permitted`。
     * 本仓测试规模不大，串行的代价可以忽略，换来 CI 的确定性。
     */
    fileParallelism: false,
    // 跨仓快照用「逐字节比对」而非 vitest 内建快照，避免快照文件格式随
    // vitest 版本漂移 —— 基线快照是纯文本 HTML，可直接 diff。
    snapshotFormat: { printBasicPrototype: false },
  },
});
