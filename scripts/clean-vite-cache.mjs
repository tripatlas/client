#!/usr/bin/env node
/**
 * 清理 Vite / Vitest 的转换缓存（`node_modules/.vite`）。
 * ---------------------------------------------------------------
 * 【为什么必须清】
 * Vite 会把依赖的转换结果缓存进 `node_modules/.vite/`。当**工作区里的依赖**
 * （例如共享包的本地构建产物，或通过 `link:shared` 指向的目录）被替换成新版本时，
 * 这份缓存**可能仍是旧的** —— 于是会出现非常迷惑的现象：
 *
 *   命令行脚本算出**新**结果，而 `vitest` 算出**旧**结果；
 *   或者更糟：**旧渲染器的产物与旧基线一致，于是测试「假绿」**。
 *
 * 共享包线每次改动金额引擎都会内联进渲染器运行时（`runtime_hash` 变），
 * 产物字节随之改变 —— 这类静默的缓存命中会直接让跨仓视觉门禁失效。
 *
 * 【用法】
 *   node scripts/clean-vite-cache.mjs
 *
 * 退出码：0 成功（缓存不存在也算成功）。
 */
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = path.join(ROOT, 'node_modules', '.vite');

if (!existsSync(CACHE_DIR)) {
  process.stdout.write('[clean] 无 Vite 缓存目录，跳过。\n');
  process.exit(0);
}

try {
  rmSync(CACHE_DIR, { recursive: true, force: true });
  process.stdout.write('[clean] 已清理 Vite / Vitest 转换缓存。\n');
} catch (error) {
  process.stderr.write(`[clean] 清理失败：${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
