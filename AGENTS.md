# AGENTS.md — 客户端仓（tripatlas-client，已迁移）

> [!IMPORTANT]
> **本仓库已停止开发与维护，不再接受新功能、修复或发布。** 所有后续开发已迁移至单仓库
> [tripatlas/tripatlas](https://github.com/tripatlas/tripatlas)：移动端 → `apps/mobile`，
> Web → `apps/web`，服务端 → `apps/server`，共享包 → `packages/core` / `packages/local-data` / `packages/ui`。
> 本仓库的 CI、发布与依赖更新流程均已停用。
> **编码代理与贡献者请不要在本仓库继续开发或提交改动，请前往新仓库并遵循其 `AGENTS.md`。**

> 以下为迁移前的历史操作约定，仅存档参考；其中命令、CI 与跨仓流程可能已失效。

给在本仓库改代码的编码代理与贡献者的操作约定。
产品定位、环境变量、目录树、路由表见 [README.md](./README.md)；
联调、Android 打包、共享包升级见 `docs/`。

---

## 0. 代码即文档

本仓**不以仓库外文档为真源**：可核对的文档只有仓库内的代码、类型、测试、注释、
`README.md`、`AGENTS.md` 与 [`TODO.md`](./TODO.md)。

- 注释解释**为什么**（约束、顺序、踩过的坑），不解释「是什么」；行为变更时同步改注释，
  行为已不存在就把注释与代码一起删掉，不留过时描述与死代码。
- 行为 / 接口 / 配置变更时同步更新 `README.md`、本文件与 `TODO.md` 的对应条目。
- 不引用本机路径或仓库外文档；仓库卫生由 `npm run check:hygiene` 强制。
- 本仓库已停止维护并迁移至 `tripatlas/tripatlas`；不要在旧仓继续按本文档推进开发，[`TODO.md`](./TODO.md) 中的旧待办已废弃。

---

## 1. 定位与依赖方向

Capacitor 8 + React 18 + Vite 5 + TypeScript 的移动端客户端（Android 为主，浏览器可跑）。

- 数据来源两条：连服务端时走平台仓 HTTP API；不连服务端时走本机 Dexie（IndexedDB，**空库起步**）。
- 依赖方向**单向**：本仓 → `@tripatlas/shared`（npm 包）。
  契约、金额、分摊、结算、阶段推导、导入解析、行程渲染**全部来自共享包**。
- 本仓只负责：壳（页面/路由/状态）、平台适配、API 调用、本地存储与离线队列。

因此**不要**在本仓重新实现金额、分摊、结算、阶段推导或行程模板 —— 共享包已有唯一实现。

---

## 2. 命令与验证顺序

Node ≥ 22（Capacitor CLI 要求）。JDK 21 仅在编译 APK 时需要。

| 命令 | 用途 |
|---|---|
| `npm run dev` | 开发服务器（5174，`/api` 代理到 `127.0.0.1:8080`） |
| `npm run typecheck` | `tsc --noEmit`（含未使用变量/参数检查） |
| `npm run lint` | ESLint（`--max-warnings 0`） |
| `npm test` | 清 Vite 缓存后跑 vitest |
| `npm run verify:visual` | 同源渲染门禁（本仓内） |
| `npm run verify:shared` | 基线快照与渲染器逐字节对拍 |
| `npm run verify:cross-repo -- <平台仓根目录>` | 跨仓对拍（历史 CI 用，已停用） |
| `npm run check:hygiene` | 仓库卫生检查（见 §5） |
| `npm run link:shared -- <共享包目录>` | 指向本地未发布的共享包构建产物 |
| `npm run cap:sync` / `npm run android:assemble` | 同步原生工程 / 打 debug APK |

改完代码的自检顺序：`typecheck` → `lint` → `test` → `check:hygiene`。
改了共享包源码则先在共享包目录 `npm run build`，再回来跑测试（否则测的是旧 `dist`）。

---

## 3. 代码地图

| 目录 | 职责 |
|---|---|
| `src/api/` | HTTP 客户端与响应类型（`client.ts` 是唯一出口，统一错误模型） |
| `src/config/connection.ts` | 运行时连接配置：地址校验、归一化、订阅 |
| `src/data/repository.ts` | 仓储门面：远端 / 本地两套实现，同一接口 |
| `src/db/local.ts` | Dexie 表结构（**只定义存储，不含算法与预置数据**） |
| `src/sync/` | 离线队列（outbox）、合并、覆盖层、同步引擎、状态订阅 |
| `src/lib/tripRender.ts` | 行程渲染桥：调用共享包渲染器 + 样式作用域 + 运行时脚本激活 |
| `src/platform/` | 平台差异的**唯一**允许落点（Capacitor 插件、文件导出、存储、返回键） |
| `src/pages/` | 页面编排（路由见 `src/router.tsx`，hash 路由） |
| `src/components/` | 通用组件（含 `TripHtmlView` 挂载点） |
| `src/test/` | vitest 用例、夹具、渲染基线快照 |

页面里**不得**出现平台差异代码，也不得出现业务算法（都下沉到 `platform/` 与共享包）。

---

## 4. 硬性约束（大多由工具层强制）

1. **未使用即失败**：`tsconfig` 开了 `noUnusedLocals` / `noUnusedParameters`，
   ESLint 对未使用变量报错（`_` 前缀可豁免）。无用变量/导入直接让 `npm run typecheck` 红。
2. **地址不硬编码**：`src/**` 禁止字面量 `http(s)://` 与 `localhost` / `127.0.0.1`。
   豁免只有两处：`src/config/connection.ts`（校验实现本身）、`src/components/MapView.tsx`（厂商固定 SDK 地址）。
   服务端地址一律由用户在登录页**运行时输入**。
3. **不得引入第二套金额实现**：`decimal.js` / `big.js` / `bignumber.js` 被 ESLint 拦死。
4. **同源渲染只有一条路**：`src/lib/tripRender.ts` 调用共享包 `renderTripHtml`。
   不得另写一套行程 HTML 模板或第二套渲染器 —— 否则 App 内看到的与导出的文件会悄悄分叉。
5. **基线快照不得手改**：`src/test/__snapshots__/trip-render-reference.html`
   必须由 `node scripts/verify-shared-render.mjs --write` 产出。
6. **仓库卫生**（`npm run check:hygiene`，原 CI 也跑，已停用）：
   - 不得出现本机相关内容：绝对路径（盘符形式 / 用户主目录形式）、本机用户名与主机名、
     个人目录结构、本机专属运行产物路径；改用相对路径、环境变量或显式参数。
   - 不得引用仓库外的本地材料：文档路径、章节号、外部需求/设计文档编号一律不写；
     跨仓协作只提**仓库名 + 相对路径 + 环境变量名**。
   - 该脚本的禁用模式是**运行时由片段拼装**的（脚本自己也在扫描范围内）。
     改它时保持这一性质，不要把模式改回明文字面量 —— 否则脚本会把自己判为违规。

---

## 5. 注释规范

注释解释**为什么**，不解释**是什么**。代码本身已经说清「做了什么」时，不写注释。

- 不要写复述代码的行内注释（`// 注入作用域 CSS。` 紧贴 `injectScopedCss(...)` 这类）。
- 不要留过时描述：改了行为就同步改注释；行为已不存在就删注释。
  典型：某个「X 秒内可撤销」的注释，若撤销能力没有接线，就只描述**当前**行为。
- 保留真正有价值的注释：跨账号/跨端/离线的坑、顺序敏感、幂等、为何不能这样写、
  契约边界。这类注释删掉会把踩过的坑重新踩一遍。
- 不要保留被注释掉的代码块；要留历史就交给 git。
- 分区标题（`/* ── 账单 ── */`）与编号标签（`// E02 新建账单`）属于导航，可保留。

---

## 6. 死代码、重复实现与补丁规范

- 删净：无用变量、无用参数、无用导入、私有死函数、只写不读的状态字段、
  计算了但从不使用的中间结果、被新实现取代的旧逻辑。
- **但不要动「预留」的代码**：如果某导出/参数带明确注释说明是为某个未来能力保留的
  （例如「预留给后续 X」），或属于平台适配层的公开接口，即使当前没有调用点也保留。
  判断依据是**有没有说明用途**，不是「有没有人调用」。
- 本仓当前已标注的预留面（不要因为 grep 不到调用点就删）：
  `src/platform/capacitor.ts` 的 `getPlatformId` / `readNativePreference` / `writeNativePreference`、
  `src/styles/tokens.ts` 的 `APP_TOKEN_ENTRIES`、`src/sync/engine.ts` 的 `resetSyncEngine`
  （已按当前工作树 grep 核实）。待办与后续对齐清单统一登记在 [`TODO.md`](./TODO.md)。
- 不确定时先查：`git log` 看它是新加的还是一直没人用的；看是否有对应测试或文档承诺。
- **同一能力只允许一处实现**：金额、分摊、结算、阶段推导、行程渲染全部来自共享包；
  段筛选、地图聚焦等交互规则若共享包已有，不得在本仓复制一份。新增前先查 `@tripatlas/shared` 与平台仓。
- **禁止补丁套补丁**：先定位根因再改代码。上一轮已有同类补丁时，先评估合并或替换，
  不得在症状处再叠开关 / 特判 / 复制代码。问题反复出现时先查 `git log`，确认上一轮到底改了什么。
- **测试要验证真实行为**：不得只断言「元素存在 / 函数被调用」；不得先构造好 DOM 再单独执行脚本，
  绕开真实加载时序来让测试变绿。测试绿 ≠ 功能可用，交付前要在真实时序下复核一遍。

---

## 7. 已知陷阱

- **同步游标**：pull 游标只由 pull 写。push 返回的 `server_cursor` 与「我拉到哪了」无关，
  把它写进 pull 游标会让别人期间的变更被永久跳过。
- **本地账单要区分来源**：`origin: 'local'` 才是待合并的本地自记；`'cache'` 是服务端账单的
  离线副本，当待合并数据会「把已有账单再创建一遍」。
- **无归属的队列条目**不自动推送，只能由用户主动重试认领（共享设备上避免串号）。
- **连接是运行时可变的**：`getRepository()` 随连接版本号重建单例，页面里不要缓存仓储实例。
- **路由是 hash 路由**：Capacitor WebView 从 `https://localhost` 加载本地资产，别改成 history 路由。
- **模式切换**：本地模式与远端模式共用同一套仓储接口，新增方法必须两边都实现。

---

## 8. 提交前清单

1. `npm run typecheck`、`npm run lint`、`npm test` 全绿。
2. 动了渲染或共享包相关：`npm run verify:visual`（必要时 `verify:shared`）。
3. `npm run check:hygiene` 零违规。
4. 新增文案/注释里没有本机路径、没有仓库外文档引用。
5. 本次是否顺手留下了复述型注释或死代码（对照 §5 / §6 自查）。
6. 本次是否引入重复实现或补丁套补丁？新增测试是否只断言「元素存在」而未验证真实行为？
7. 提交信息只写**改了什么、为什么**；**不要**加 `Co-Authored-By` 之类署名 trailer
   （包括 AI / 编码工具的署名）。作者身份由 `git config` 决定，不在消息里重复声明。
