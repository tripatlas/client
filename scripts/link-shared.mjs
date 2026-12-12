#!/usr/bin/env node
/**
 * 可选：把共享包指向**本地构建产物**（仅本地联调时需要）。
 * ---------------------------------------------------------------
 * 用法：
 *   npm run link:shared -- <共享包目录>
 *   例：npm run link:shared -- ../some-checkout/packages/shared
 *
 * 【设计约束】
 * - 目标路径**一律来自命令行参数**，本脚本内不含任何路径字面量；
 * - 使用 `npm install --no-save --no-package-lock`：
 *   既不改 `package.json`，也不改 `package-lock.json` ——
 *   「指向本地构建产物」是一次**可选动作**，不是仓库的固有依赖；
 * - 正式依赖始终是 registry 版本（见 `package.json`），
 *   本仓库在任何机器上 `npm install` 都能装上。
 *
 * 退出码：0 成功；1 参数缺失或安装失败。
 */
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);

if (args.length === 0) {
  process.stderr.write('用法：npm run link:shared -- <共享包目录>\n');
  process.stderr.write('例如：npm run link:shared -- ../some-checkout/packages/shared\n');
  process.exit(1);
}

const target = args[0];
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

process.stdout.write(`[link:shared] 指向本地共享包：${target}\n`);

const result = spawnSync(npm, ['install', '--no-save', '--no-package-lock', target], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

if (result.error) {
  process.stderr.write(`[link:shared] 执行失败：${result.error.message}\n`);
  process.exit(1);
}

process.exit(result.status ?? 1);
