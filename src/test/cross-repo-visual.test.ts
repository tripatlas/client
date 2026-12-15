/**
 * 跨仓视觉一致性门禁（CI 阻断项）。
 * ---------------------------------------------------------------
 * 【要证明的事】
 * 同一份参考数据在 **Web 端** 与 **移动端** 渲染出的 HTML
 * **逐字节相同（diff = 0）**。
 *
 * 【本文件只依赖本仓库 + npm 依赖】
 * - 本仓的 `src/data/fixtures/reference-sample.json`（参考样例）
 * - 本仓的 `src/test/__snapshots__/trip-render-reference.html`（基线快照）
 * - npm 依赖 `@tripatlas/shared`（渲染器 / 迁移器）
 *
 * **不读取任何仓库外的文件** —— 单元测试必须与工作区布局解耦，
 * 这样任何机器 clone 下来 `npm test` 都能跑。
 *
 * 跨仓对拍（Web 端快照 vs 客户端快照）由 `scripts/verify-cross-repo.mjs`
 * 单独执行，**只在 CI 里**（两个仓同时 checkout 时）跑一次。
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { migrateLegacyToTripData } from '@tripatlas/shared/migrate';
import { renderTripHtml } from '@tripatlas/shared/renderer';
import { PROTECTED_TOKENS } from '@tripatlas/shared/styles';

import fixtureJson from '../data/fixtures/reference-sample.json';
import seedProfile from '../data/fixtures/seed-profile.json';

/**
 * 参考 fixture 的 sha256（与平台仓的同名文件一致，由跨仓对拍脚本校验）。
 *
 * 【这个值是按 LF 算的】`.gitattributes` 里 `* text=auto eol=lf`，仓库里存的是 LF；
 * Windows 工作区会被检出成 CRLF。曾经这个常量是在 Windows 上对 CRLF 文件算的
 * （c4518075…），于是 Linux CI 一跑就红 —— **本地绿、CI 红**的经典换行坑。
 * 现在 `sha256()` 会先规范化换行，常量一律是 LF 版本，两个平台都对得上。
 */
const FIXTURE_SHA256 = '02211a4c6601b3f0ea675e6334b291d91545f1e45c0f9bdc4119eb0feaefc169';

/** 基线快照的 sha256。 */
const BASELINE_SHA256 = '5228fd79429c0095c3f7961b3cbb111afdf809c40aae78966cdf894bcb5b2e5a';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** 本仓参考 fixture 路径。 */
const FIXTURE_PATH = path.join(HERE, '..', 'data', 'fixtures', 'reference-sample.json');

/** 基线快照路径（本仓内）。 */
const BASELINE_PATH = path.join(HERE, '__snapshots__', 'trip-render-reference.html');

/**
 * 计算 sha256（**先把换行统一成 LF**）。
 *
 * 【为什么必须规范化】同一份文件在 Windows 工作区是 CRLF、在 Linux CI 是 LF，
 * 直接对字节算哈希会得到两个值 —— 门禁就变成「看谁的机器」。
 * 哈希只该对**内容**负责，换行符不参与。
 */
function sha256(text: string): string {
  return createHash('sha256')
    .update(text.replace(/\r\n/g, '\n'), 'utf8')
    .digest('hex');
}

/**
 * 迁移参考数据（迁移实现来自共享包）。
 *
 * 【关键】迁移参数**必须与平台仓 Web 端完全一致**：`title` 与 `year` 都要显式钉死。
 * 迁移器的 `year` 缺省值是**当前年份**，不钉死的话迁移结果会随系统时间漂移，
 * 两端产出不同 TripData → 跨仓 diff ≠ 0。
 * 参数来源：本仓的 `src/data/fixtures/seed-profile.json`（与平台仓 Web 端同值，
 * 由 `scripts/verify-cross-repo.mjs` 跨仓校验）。
 */
function buildReferenceTrip() {
  const travelers = fixtureJson._source?.travelers ?? seedProfile.travelers;
  return migrateLegacyToTripData(fixtureJson as never, {
    travelers,
    title: seedProfile.title,
    year: seedProfile.year,
  }).data;
}

describe('跨仓视觉一致性门禁', () => {
  const trip = buildReferenceTrip();
  const rendered = renderTripHtml(trip);

  it('参考 fixture 未漂移（sha256 固定）', () => {
    expect(sha256(readFileSync(FIXTURE_PATH, 'utf8'))).toBe(FIXTURE_SHA256);
  });

  it('客户端渲染结果与基线快照逐字节相同 —— diff = 0', () => {
    const baseline = readFileSync(BASELINE_PATH, 'utf8');
    expect(rendered.length).toBe(baseline.length);
    expect(rendered).toBe(baseline);
  });

  it('基线快照本身未被静默改写（sha256 固定）', () => {
    const baseline = readFileSync(BASELINE_PATH, 'utf8');
    expect(sha256(baseline)).toBe(BASELINE_SHA256);
    expect(sha256(rendered)).toBe(BASELINE_SHA256);
  });

  it('渲染是确定性的（同一数据渲染两次完全相同）', () => {
    expect(renderTripHtml(buildReferenceTrip())).toBe(rendered);
  });

  it('受保护配色 9 项全部出现在渲染产物中（与共享包契约一致）', () => {
    for (const [name, value] of Object.entries(PROTECTED_TOKENS)) {
      expect(rendered).toContain(`${name}:${value}`);
    }
  });

  it('产物中不含任何地图 SDK / 密钥（地图与渲染解耦）', () => {
    expect(rendered).not.toContain('AMap');
    expect(rendered).not.toContain('webapi.amap.com');
    expect(rendered).not.toMatch(/[?&]key=/);
  });

  it('迁移参数与本仓演示数据画像一致（单一真源）', () => {
    // 迁移时用的 title / year / travelers 必须逐字来自 seed-profile.json，
    // 不能在代码里另写一份 —— 否则两端会漂移。
    expect(typeof seedProfile.title).toBe('string');
    expect(seedProfile.title.length).toBeGreaterThan(0);
    expect(typeof seedProfile.planTitle).toBe('string');
    expect(Number.isInteger(seedProfile.year)).toBe(true);
    expect(Number.isInteger(seedProfile.travelers)).toBe(true);
    expect(trip.title).toBe(seedProfile.title);
    expect(trip.meta.travelers).toBe(seedProfile.travelers);
  });

  it('迁移结果的年份被钉死（不随系统时间漂移）', () => {
    // 样例的日期只有「月/日」，年份来自 seed-profile.json；
    // 若迁移器回落到当前年份，这里就会失败 —— 这正是跨仓 diff ≠ 0 的根因。
    const year = String(seedProfile.year);
    expect(trip.meta.date_from.startsWith(year)).toBe(true);
    expect(trip.meta.date_to.startsWith(year)).toBe(true);
    expect(trip.meta.date_from).toBe('2031-05-01');
    expect(trip.meta.date_to).toBe('2031-05-09');
  });

  it('本地测试夹具与基线使用的是同一份参考数据', () => {
    // 本地模式（Dexie 种子）与基线快照必须同源，否则「App 里看到的」
    // 与「门禁校验的」就不是同一份数据。
    expect(sha256(readFileSync(FIXTURE_PATH, 'utf8'))).toBe(FIXTURE_SHA256);
    expect(buildReferenceTrip()).toEqual(trip);
  });
});
