#!/usr/bin/env node
/**
 * 共享包导入冒烟 + 跨仓视觉基线生成器。
 * ---------------------------------------------------------------
 * 用法：
 *   node scripts/verify-shared-render.mjs            # 校验（diff = 0）
 *   node scripts/verify-shared-render.mjs --write    # 重新生成基线快照
 *
 * 【它证明什么】
 * 1. 客户端**真的**能 `import { renderTripHtml } from '@tripatlas/shared'`
 *    并跑通（不是纸面依赖）；
 * 2. 同一份参考数据，客户端用共享包渲染出的 HTML 与**仓库存档的基线快照**
 *    **逐字节相同**（diff = 0）—— 这就是「跨仓视觉一致性门禁」的载体；
 * 3. 基线快照由共享包产出，而平台仓的 Web 端消费的是**同一个** `renderTripHtml`
 *    与**同一份**参考数据 → 三端（Web / 移动端 / 导出 HTML）必然一致。
 *
 * 基线快照路径：`src/test/__snapshots__/trip-render-reference.html`（**存放在客户端仓内**，
 * 不依赖平台仓的运行时）。
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderTripHtml } from '@tripatlas/shared/renderer';
import { migrateLegacyToTripData } from '@tripatlas/shared/migrate';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const FIXTURE_PATH = path.join(ROOT, 'src', 'data', 'fixtures', 'reference-sample.json');
const SEED_PROFILE_PATH = path.join(ROOT, 'src', 'data', 'fixtures', 'seed-profile.json');
const BASELINE_PATH = path.join(ROOT, 'src', 'test', '__snapshots__', 'trip-render-reference.html');

/**
 * 参考 fixture 的 sha256（与测试用例中的常量保持一致）。
 *
 * 【按 LF 算】`.gitattributes` 是 `* text=auto eol=lf`，仓库里存 LF；
 * Windows 工作区检出成 CRLF。若把 CRLF 的哈希钉在这里，Linux CI 必红。
 */
export const FIXTURE_SHA256 = '02211a4c6601b3f0ea675e6334b291d91545f1e45c0f9bdc4119eb0feaefc169';

/**
 * 计算 sha256（**先把换行统一成 LF**）。
 *
 * 哈希只对内容负责，不该随「谁在哪个系统上跑」变化 —— 否则本地绿、CI 红。
 */
function sha256(text) {
  return createHash('sha256')
    .update(text.replace(/\r\n/g, '\n'), 'utf8')
    .digest('hex');
}

/**
 * 读取并迁移参考数据（迁移逻辑来自共享包，本仓不重写）。
 *
 * 【关键】迁移参数必须与平台仓的 Web 端**完全一致**：
 * `title` 与 `year` 都要显式钉死 —— 迁移器的 `year` 缺省值是**当前年份**，
 * 不钉死的话迁移结果会随系统时间漂移，客户端与 Web 端的 TripData 就不一致。
 * 参数来源：`src/data/fixtures/seed-profile.json`（与 `src/db/local.ts` 共用同一份）。
 */
function buildReferenceTrip() {
  const raw = readFileSync(FIXTURE_PATH, 'utf8');
  const legacy = JSON.parse(raw);
  const profile = JSON.parse(readFileSync(SEED_PROFILE_PATH, 'utf8'));
  const travelers = legacy._source?.travelers ?? profile.travelers;
  return {
    legacy,
    trip: migrateLegacyToTripData(legacy, {
      travelers,
      title: profile.title,
      year: profile.year,
    }).data,
  };
}

/** 主流程。 */
function main() {
  const write = process.argv.includes('--write');

  const fixtureRaw = readFileSync(FIXTURE_PATH, 'utf8');
  const fixtureHash = sha256(fixtureRaw);
  const { trip } = buildReferenceTrip();

  const html = renderTripHtml(trip);
  const htmlHash = sha256(html);

  process.stdout.write('── 共享包导入冒烟 ──────────────────────────────\n');
  process.stdout.write(`@tripatlas/shared 渲染入口 : renderTripHtml\n`);
  process.stdout.write(`契约版本                 : ${trip.contract_version}\n`);
  process.stdout.write(`渲染器版本               : ${trip.renderer_version}\n`);
  process.stdout.write(`行程标题                 : ${trip.title}\n`);
  process.stdout.write(`行程日 / 地点 / 交通段   : ${trip.days.length} / ${trip.places.length} / ${trip.segments.length}\n`);
  process.stdout.write(`fixture sha256           : ${fixtureHash}\n`);
  process.stdout.write(`渲染产物字节数           : ${Buffer.byteLength(html, 'utf8')}\n`);
  process.stdout.write(`渲染产物 sha256          : ${htmlHash}\n`);
  process.stdout.write('── 渲染产物前 600 字符 ───────────────────────\n');
  process.stdout.write(`${html.slice(0, 600)}\n`);
  process.stdout.write('──────────────────────────────────────────────\n');

  if (fixtureHash !== FIXTURE_SHA256) {
    process.stderr.write(
      `[FAIL] 参考 fixture 已漂移：期望 ${FIXTURE_SHA256}，实际 ${fixtureHash}\n` +
        '       fixture 与平台仓的 packages/shared/src/__fixtures__/reference-sample.json 必须保持一致。\n',
    );
    process.exitCode = 1;
    return;
  }

  if (write) {
    mkdirSync(path.dirname(BASELINE_PATH), { recursive: true });
    writeFileSync(BASELINE_PATH, html, 'utf8');
    process.stdout.write(`[OK] 基线快照已写入：${path.relative(ROOT, BASELINE_PATH)}\n`);
    process.stdout.write(`[OK] 基线 sha256：${htmlHash}\n`);
    return;
  }

  if (!existsSync(BASELINE_PATH)) {
    process.stderr.write(
      `[FAIL] 基线快照不存在：${path.relative(ROOT, BASELINE_PATH)}\n` +
        '       请运行：node scripts/verify-shared-render.mjs --write\n',
    );
    process.exitCode = 1;
    return;
  }

  const baseline = readFileSync(BASELINE_PATH, 'utf8');
  if (baseline !== html) {
    process.stderr.write(
      `[FAIL] 跨仓视觉一致性门禁未通过：渲染结果与基线快照 **diff ≠ 0**\n` +
        `       基线 sha256：${sha256(baseline)}\n` +
        `       当前 sha256：${htmlHash}\n` +
        '       若共享包升级导致渲染产物变化，请人工确认后运行 ' +
        '`node scripts/verify-shared-render.mjs --write` 更新基线。\n',
    );
    process.exitCode = 1;
    return;
  }

  process.stdout.write('[OK] 跨仓视觉一致性门禁通过：渲染结果与基线快照 **diff = 0**\n');
}

main();
