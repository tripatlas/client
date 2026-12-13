#!/usr/bin/env node
/**
 * 跨仓一致性对拍（**CI 专用**，不进 `npm test`）。
 * ---------------------------------------------------------------
 * 用法：
 *   node scripts/verify-cross-repo.mjs <平台仓根目录>
 *
 * 【为什么要独立于单元测试】
 * 单元测试必须**只依赖本仓库 + npm 依赖**，这样任何机器 clone 下来
 * `npm test` 都能跑（不依赖工作区布局）。
 * 跨仓对拍需要同时看到两个仓，因此**只在 CI 里**（两个仓都在 checkout 里）
 * 单独跑一次。本脚本的所有路径都来自命令行参数，不含任何路径字面量。
 *
 * 比对项：
 * 1. 平台仓 Web 端的基线快照  vs  本仓基线快照  → 逐字节相同（diff = 0）
 * 2. 平台仓的参考样例         vs  本仓参考样例  → 逐字节相同
 * 3. 平台仓 Web 端的迁移参数   vs  本仓参考行程画像 → 标题 / 年份 / 人数一致
 * 4. 平台仓 Web 端确实消费同一个 `renderTripHtml`（同源断言）
 *
 * 退出码：0 全部通过；1 有不一致。
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_ROOT = path.resolve(HERE, '..');

/** 平台仓根目录（来自命令行参数）。 */
const platformRoot = process.argv[2];

if (!platformRoot) {
  process.stderr.write('用法：node scripts/verify-cross-repo.mjs <平台仓根目录>\n');
  process.exit(1);
}

/** 计算 sha256。 */
function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** 读取文本；不存在时返回 null。 */
function readTextOrNull(filePath) {
  try {
    return existsSync(filePath) ? readFileSync(filePath, 'utf8') : null;
  } catch {
    return null;
  }
}

/** 比对结果收集器。 */
const results = [];

/**
 * 记录一条比对结果。
 *
 * @param {string} label 比对项
 * @param {boolean} passed 是否通过
 * @param {string} detail 详情
 */
function record(label, passed, detail) {
  results.push({ label, passed, detail });
}

/* ── 1) 基线快照逐字节对拍 ─────────────────────────────────── */

const clientBaselinePath = path.join(
  CLIENT_ROOT,
  'src',
  'test',
  '__snapshots__',
  'trip-render-reference.html',
);
const platformBaselinePath = path.join(
  platformRoot,
  'apps',
  'web',
  'src',
  'test',
  '__snapshots__',
  'trip-render-reference.html',
);

const clientBaseline = readTextOrNull(clientBaselinePath);
const platformBaseline = readTextOrNull(platformBaselinePath);

if (!clientBaseline) {
  record('基线快照', false, '本仓基线快照缺失');
} else if (!platformBaseline) {
  record('基线快照', false, '平台仓 Web 端基线快照缺失（尚未落库）');
} else {
  const same = clientBaseline === platformBaseline;
  record(
    '基线快照（Web vs 客户端 diff = 0）',
    same,
    same
      ? `逐字节相同，sha256 = ${sha256(clientBaseline)}`
      : `不一致：平台仓 ${sha256(platformBaseline)} vs 客户端 ${sha256(clientBaseline)}`,
  );
}

/* ── 2) 参考样例逐字节对拍 ─────────────────────────────────── */

const clientFixturePath = path.join(
  CLIENT_ROOT,
  'src',
  'data',
  'fixtures',
  'reference-sample.json',
);
const platformFixturePath = path.join(
  platformRoot,
  'packages',
  'shared',
  'src',
  '__fixtures__',
  'reference-sample.json',
);

const clientFixture = readTextOrNull(clientFixturePath);
const platformFixture = readTextOrNull(platformFixturePath);

if (!clientFixture || !platformFixture) {
  record('参考样例', false, '参考样例缺失（客户端或平台仓）');
} else {
  const same = clientFixture === platformFixture;
  record(
    '参考样例（平台仓 vs 客户端）',
    same,
    same
      ? `逐字节相同，sha256 = ${sha256(clientFixture)}`
      : `不一致：平台仓 ${sha256(platformFixture)} vs 客户端 ${sha256(clientFixture)}`,
  );
}

/* ── 3) 迁移参数一致性 ─────────────────────────────────────── */

const clientProfile = readTextOrNull(
  path.join(CLIENT_ROOT, 'src', 'data', 'fixtures', 'seed-profile.json'),
);
const platformSeed = readTextOrNull(
  path.join(platformRoot, 'apps', 'web', 'src', 'data', 'referenceTrip.ts'),
);

if (!clientProfile || !platformSeed) {
  record('迁移参数', false, '参考行程画像或平台仓 Web 端参考行程构造器缺失');
} else {
  const profile = JSON.parse(clientProfile);
  // 引号风格容错：单双引号都接受，避免平台仓改格式化就把门禁打红。
  const checks = [
    ['标题', [`title: '${profile.title}'`, `title: "${profile.title}"`]],
    ['年份', [`year: ${profile.year}`]],
    ['人数', [`travelers: ${profile.travelers}`]],
  ];
  const missing = checks.filter(([, needles]) => !needles.some((n) => platformSeed.includes(n)));
  record(
    '迁移参数（平台仓 Web 端 vs 客户端画像）',
    missing.length === 0,
    missing.length === 0
      ? `标题 / 年份 / 人数三项一致（${profile.title} / ${profile.year} / ${profile.travelers}）`
      : `不一致，平台仓 Web 端未使用：${missing.map(([name]) => name).join('、')}`,
  );
}

/* ── 3b) 基线快照的哈希锚定 + 生成器存在性 ──────────────────── */
// 上面的「基线快照逐字节对拍」是权威判据；这里再钉两件事：
//   ① 基线哈希等于双方约定的常量（防止有人同时改两边却不知情）；
//   ② 平台仓 Web 端存在**基线生成脚本**（保证基线是渲染器产出，不是手写）。
// ⚠️ 这个常量必须与 `src/test/cross-repo-visual.test.ts` 的 BASELINE_SHA256
//    和 `scripts/verify-shared-render.mjs` 的输出保持一致 —— 三处任一漏改，
//    CI 就会在「基线哈希锚定」这一步红（渲染器一改基线就得三处同改）。
const EXPECTED_BASELINE_SHA256 =
  'f45c65d6241f9a06218341fa4e993a650c26780e40308ea9a750953a2ee8d149';

if (clientBaseline) {
  const actual = sha256(clientBaseline);
  record(
    '基线哈希锚定',
    actual === EXPECTED_BASELINE_SHA256,
    actual === EXPECTED_BASELINE_SHA256
      ? `与约定常量一致（${actual}）`
      : `与约定常量不一致：期望 ${EXPECTED_BASELINE_SHA256}，实际 ${actual}`,
  );
}

const platformGeneratorExists = [
  path.join(platformRoot, 'apps', 'web', 'scripts', 'generate-render-baseline.ts'),
  path.join(platformRoot, 'apps', 'web', 'scripts', 'generate-render-baseline.mjs'),
].some((candidate) => existsSync(candidate));

record(
  '平台仓基线生成器（保证基线非手写）',
  platformGeneratorExists,
  platformGeneratorExists ? '已找到基线生成脚本' : '未找到基线生成脚本（Web 端尚未提供）',
);

/* ── 4) 同源断言 ───────────────────────────────────────────── */

const platformBridge = readTextOrNull(
  path.join(platformRoot, 'apps', 'web', 'src', 'lib', 'tripRender.ts'),
);

if (!platformBridge) {
  record('同源渲染', false, '平台仓 Web 端渲染桥源码缺失');
} else {
  const usesSharedRenderer =
    /import\s*\{[^}]*renderTripHtml[^}]*\}\s*from\s*'@tripatlas\/shared\/renderer'/.test(
      platformBridge,
    );
  record(
    '同源渲染（Web 端调用同一个 renderTripHtml）',
    usesSharedRenderer,
    usesSharedRenderer ? '已确认消费 @tripatlas/shared/renderer' : '未发现对共享包渲染器的引用',
  );
}

/* ── 输出 ──────────────────────────────────────────────────── */

process.stdout.write('── 跨仓一致性对拍 ────────────────────────────\n');
for (const result of results) {
  process.stdout.write(`${result.passed ? '[OK]  ' : '[FAIL]'} ${result.label}\n`);
  process.stdout.write(`        ${result.detail}\n`);
}
process.stdout.write('──────────────────────────────────────────────\n');

const failed = results.filter((result) => !result.passed);
if (failed.length > 0) {
  process.stderr.write(`[FAIL] 跨仓对拍未通过：${failed.length}/${results.length} 项不一致。\n`);
  process.exit(1);
}

process.stdout.write(`[OK] 跨仓对拍全部通过（${results.length} 项）。\n`);
