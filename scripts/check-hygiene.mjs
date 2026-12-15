#!/usr/bin/env node
/**
 * 仓库卫生检查（提交前自检 / CI 门禁）。
 * ---------------------------------------------------------------
 * 检查两类**绝不允许出现在本仓库**的内容：
 *
 * 1. **本机相关内容** —— 绝对路径、用户主目录、本机用户名 / 工作目录标记、
 *    本机专属时间戳；
 * 2. **上游文档身份** —— 指向仓库外本地材料的路径、文档章节号式引用、
 *    旧参考样例文件名、上游行程原名。
 *
 * ⚠️ **为什么模式表要拆成片段拼接？**
 * 因为这个脚本自己也要被扫描。如果把禁用模式**明文**写在脚本里，
 * 它自己就会被判为违规 —— 鸡生蛋问题。因此所有模式都在运行时由片段拼出来，
 * 仓库里永远不会出现这些明文字面量。
 * （改这个脚本时请保持这一性质，否则「仓库内零命中」会被自己打破。）
 *
 * 用法：
 *   node scripts/check-hygiene.mjs          # 检查
 *   node scripts/check-hygiene.mjs --quiet  # 只输出结论
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const QUIET = process.argv.includes('--quiet');

/** 扫描范围（相对仓库根）。 */
const SCAN_TARGETS = [
  'src',
  'scripts',
  'docs',
  'README.md',
  'AGENTS.md',
  'TODO.md',
  '.npmrc',
  '.env.example',
  'capacitor.config.ts',
  'vite.config.ts',
  '.github',
];

/** 排除的目录名（构建产物 / 依赖 / 生成物）。 */
const EXCLUDED_DIRS = new Set(['node_modules', 'dist', 'build', '.git', 'android', '.vite', 'coverage']);

/**
 * 禁用模式表。
 *
 * 每条都是「标签 + 运行时拼出的正则」。**不要**把模式明文写进来。
 */
const FORBIDDEN = [
  // ── 本机相关内容 ──
  // Windows 盘符绝对路径：`X:\…` / `X:/…`。用前后瞻排除 `https://` 这类 URL scheme。
  {
    label: 'Windows 盘符绝对路径',
    re: new RegExp('(?<![A-Za-z0-9])[A-Za-z]:[\\\\/](?![\\\\/])[A-Za-z_]'),
  },
  { label: 'Unix 用户主目录', re: new RegExp('/(?:home|Users)/') },
  { label: '本机用户名标记', re: new RegExp('De' + 'ng') },
  { label: '本机工作目录标记', re: new RegExp('Work' + 'Buddy') },
  {
    label: '带时刻的本机时间戳',
    re: new RegExp(['[0-9]{4}', '[0-9]{2}', '[0-9]{2}', '[0-9]{2}', '[0-9]{2}'].join('-')),
  },

  // ── 上游文档身份（指向仓库外本地材料 / 章节号 / 旧文件名 / 行程原名）──
  { label: '上游需求文档章节引用', re: new RegExp('PRD' + ' §') },
  { label: '上游设计文档章节引用', re: new RegExp('架构' + ' §') },
  { label: '上游功能编号引用', re: new RegExp('FR-' + '[0-9]') },
  { label: '仓库外需求文档路径', re: new RegExp('docs/01-' + 'PRD') },
  { label: '仓库外设计文档路径', re: new RegExp('docs/02-' + '架构') },
  { label: '仓库外本地材料路径', re: new RegExp(['..', '..', 'docs'].join('/')) },
  { label: '旧参考样例文件名', re: new RegExp('reference-' + 'yunnan') },
  { label: '上游行程原名（含节日字样）', re: new RegExp('2027' + '节' + '假') },
  { label: '上游行程原名（含地域字样）', re: new RegExp('节' + '假' + '云' + '南') },
];

/** 递归收集待扫描文件。 */
function collectFiles(target, base = ROOT, acc = []) {
  const full = path.join(base, target);
  let stat;
  try {
    stat = statSync(full);
  } catch {
    return acc;
  }
  if (stat.isFile()) {
    acc.push(full);
    return acc;
  }
  for (const entry of readdirSync(full)) {
    if (EXCLUDED_DIRS.has(entry)) continue;
    collectFiles(entry, full, acc);
  }
  return acc;
}

/** 主流程。 */
function main() {
  const files = SCAN_TARGETS.flatMap((target) => collectFiles(target));
  const violations = [];

  for (const file of files) {
    const content = readFileSync(file, 'utf8');
    const lines = content.split(/\r?\n/);
    lines.forEach((line, index) => {
      for (const rule of FORBIDDEN) {
        if (rule.re.test(line)) {
          violations.push({
            file: path.relative(ROOT, file),
            line: index + 1,
            label: rule.label,
            text: line.trim().slice(0, 120),
          });
        }
      }
    });
  }

  if (violations.length === 0) {
    if (!QUIET) {
      process.stdout.write(`[OK] 仓库卫生检查通过：扫描 ${files.length} 个文件，零违规。\n`);
    }
    return;
  }

  process.stderr.write(`[FAIL] 仓库卫生检查发现 ${violations.length} 处违规：\n`);
  for (const violation of violations) {
    process.stderr.write(
      `  ${violation.file}:${violation.line}  ${violation.label}  →  ${violation.text}\n`,
    );
  }
  process.stderr.write(
    '\n本仓库禁止出现：绝对路径 / 本机用户名 / 主机名 / 仓库外本地材料路径 / 文档章节号引用。\n' +
      '请改用相对路径、环境变量或显式参数。\n',
  );
  process.exitCode = 1;
}

main();
