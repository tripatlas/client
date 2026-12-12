# tripatlas-client

> **TripAtlas** —— 旅行计划 + 行程可视化 + 团队记账应用的
> **安卓 / 跨平台客户端仓**（Capacitor + React + TypeScript）。

这个仓库是一个 **Capacitor 壳 + 页面编排层**：它把行程、账单、成员、分享这些页面
在手机 / 平板 / 浏览器里跑起来，视觉表现与导出产物**逐字节一致**，离线也能用。

它与平台仓（服务端 + Web 前端 + 共享包）**并列**，两者之间
只有一个耦合点：npm 依赖 **`@tripatlas/shared`**。

---

## 铁律：不复制平台仓的任何业务逻辑

| 内容 | 唯一来源 |
|---|---|
| 数据契约（TripData 等实体与类型） | npm 依赖 `@tripatlas/shared`（`/types`） |
| 金额 / 分摊 / 结算 / 阶段推导算法 | npm 依赖 `@tripatlas/shared`（`/money`、`/split`、`/phase`、`/budget`） |
| 同源渲染器（视觉表现） | npm 依赖 `@tripatlas/shared`（`/renderer` 的 `renderTripHtml` / `renderTripFragment`） |
| 样式令牌与受保护配色 | npm 依赖 `@tripatlas/shared`（`/styles` 的 `BASE_TOKENS`） |
| 导入解析与校验 | npm 依赖 `@tripatlas/shared`（`/parser`） |
| 迁移 / 契约包导出 | npm 依赖 `@tripatlas/shared`（`/migrate`、`/export`） |
| 业务规则、接口调用、页面状态 | **本仓库**（只写 UI 与交互，不重写算法） |

> 客户端**不允许 fork** 共享包的渲染器或算法 —— 三端（Web / 移动端 / 导出 HTML）
> 必须消费**同一份** `@tripatlas/shared`，否则「App 里看到的」与「AI 侧预览的」就会割裂。
>
> **依赖方式**：本仓库把共享包当作**普通的 registry 依赖**
> （`"@tripatlas/shared": "^0.1.0"`，来自 **GitHub Packages**），
> 任何机器 clone 下来 `npm install` 都能装上，**不依赖任何目录布局约定**。
>
> 本地开发若想指向**平台仓尚未发布的最新本地构建产物**，用可选脚本（路径由你传入）：
>
> ```bash
> npm run link:shared -- <共享包目录>
> ```
>
> 该脚本用 `npm install --no-save --no-package-lock` 临时指向本地目录，
> **不改 `package.json`、不改 lock**。本仓库**不复制、不改写**共享包源码。

---

## 快速开始

### 环境要求

| 项 | 要求 |
|---|---|
| Node.js | **≥ 22**（Capacitor 8 CLI 要求 `node >= 22`） |
| JDK + Android SDK | 仅编译 APK 时需要（**JDK 21** + Platform 35），见 [docs/android-生成指南.md](docs/android-生成指南.md) |

### 安装

```bash
npm install
```

> 共享包从 **GitHub Packages** 安装（`.npmrc` 已配置 `@tripatlas:registry`
> 与 `${NODE_AUTH_TOKEN}` 占位）。鉴权 token 由**环境变量**注入，**永不入库**：
>
> ```bash
> export NODE_AUTH_TOKEN=<你的 GitHub PAT>      # Windows: $env:NODE_AUTH_TOKEN=<PAT>
> npm install
> ```
>
> 若要指向**尚未发布**的本地构建产物（可选）：
>
> ```bash
> npm run link:shared -- <共享包目录>
> ```

### 开发

```bash
npm run dev          # → http://localhost:5174
```

打开后有两种用法，**都不需要改环境变量**：

| 用法 | 操作 | 数据在哪 |
|---|---|---|
| 本地模式 | 登录页点「**跳过，本地使用**」（不需要账号） | 本机 Dexie（IndexedDB），**从空开始**，完全离线 |
| 连接服务端 | 登录页填**服务端地址**（如 `192.168.1.10:8080`）+ 邮箱密码 | 平台仓的数据库 |

服务端地址在**运行时**输入并保存在本机，换服务端不需要重新打包。

### 常用命令

| 命令 | 作用 |
|---|---|
| `npm run dev` | 开发服务器（端口 5174，`/api` 代理到 `127.0.0.1:8080`） |
| `npm run typecheck` | TypeScript 严格模式类型检查（零错误） |
| `npm test` | Vitest 全量测试（含**跨仓视觉一致性门禁**） |
| `npm run verify:visual` | 只跑跨仓视觉门禁（渲染产物 **diff = 0**） |
| `npm run verify:shared` / `npm run verify:shared-render` | 共享包导入冒烟 + 基线比对（带完整输出） |
| `npm run verify:cross-repo -- <平台仓根目录>` | 跨仓对拍：Web 端快照 vs 客户端快照（**仅 CI**：两个仓都在时跑） |
| `npm run link:shared -- <共享包目录>` | 可选：临时把共享包指向本地构建产物（不改 `package.json` / lock） |
| `npm run check:hygiene` | 仓库卫生检查（禁本机路径 / 仓库外本地材料引用），CI 也会跑 |
| `npm run build` | 类型检查 + Vite 生产构建 → `dist/` |
| `npm run cap:sync` | 构建 web 资产并同步到 Android 工程 |
| `npm run android:assemble` | 编译 debug APK |
| `npm run cap:open:android` | 用 Android Studio 打开原生工程 |

---

## 环境变量（完整清单）

本仓**只有一个**构建期变量，其余全部是运行时输入（写在设备存储里，换环境不用重新打包）。
复制 `.env.example` 为 `.env.local`（不入库）后按需修改。

| 变量 | 默认 | 说明 |
|---|---|---|
| `VITE_AMAP_KEY` | 空 | 高德地图 JS API 2.0 的浏览器端 key（公开凭证）。留空 / 加载失败 → 地图区域降级为「地点列表」，行程浏览与记账不受影响。 |

运行时（不通过环境变量，存在设备里）：

| 项 | 存放位置 | 说明 |
|---|---|---|
| 服务端地址 | `localStorage` / Preferences | 登录页「测试连接」+ 登录成功后落盘；换服务端不必重装 |
| 登录态（token / 用户） | 同上 | 退出登录会清掉 |
| 看板定位（当前节点 / 选择的方式 / 跳过 / 其他说明） | `localStorage`，键 `tripatlas.live.<planId>` | 按计划隔离，只影响本机展示 |

---

## 连接服务端（地址运行时输入）

端口由服务端 `PORT` 环境变量决定，**权威默认值是 8080**；容器编排用 `HOST_PORT`
映射到宿主端口（`${HOST_PORT:-8080}:8080`）。

客户端**不硬编码**任何端口，也**没有构建期地址**：地址在登录页输入，
落 `localStorage`（`tripatlas.connection`），由 `src/config/connection.ts` 统一校验。

| 输入 | 模式 | 行为 |
|---|---|---|
| 不填（点「跳过，本地使用」） | 本地 | Dexie 本地库，离线可用（首次进入是空列表，先新建计划） |
| `localhost:8080` / `192.168.1.10:8080` | 远端（本机 / 局域网） | 走平台仓的 API，自动补 `http://` |
| `https://api.example.dev` | 远端（生产） | 生产 API |

输入校验（`normalizeServerUrl`）：自动补协议、去尾斜杠、允许反代子路径；
拒绝非 `http(s)`、拒绝地址里带账号密码 / `?` / `#`；
`http://` + 公网主机**允许但告警**（自建服务常见），内网地址不告警。

> 早期文档里出现过 `5178`，那是草稿值；**以 8080 为准**。
> 服务端换端口只需在登录页改地址，**客户端代码零改动**。
> 详见 [docs/联调指南.md](docs/联调指南.md)。

### 本地数据合并

本地模式记的账不会因为连上服务端就消失，也不会自动乱推：
登录服务端后，计划列表页顶部会出现「本地还有 N 条账单未合并」卡片 ——
选目标计划 → 确认**成员映射**（本地成员 id 在服务端不存在，必须映射）→ 合并。
合并走离线队列（`outbox`），断网也会保留并自动重试。

---

## 目录结构

```
tripatlas-client/
├── package.json                       # 依赖 @tripatlas/shared（file: 或 GitHub Packages）
├── package-lock.json
├── tsconfig.json                      # TypeScript 严格模式
├── vite.config.ts                     # base './'（Capacitor）+ 拒绝旧 VITE_API_BASE_URL + /api 代理
├── vitest.config.ts
├── capacitor.config.ts                # appId com.tripatlas.client；webDir dist；androidScheme https
├── index.html
├── .npmrc                             # @tripatlas:registry=https://npm.pkg.github.com
├── .env.example                       # 环境变量清单
├── .github/workflows/
│   ├── ci.yml                         # 类型检查 → 测试 → 跨仓视觉门禁 → 构建 → Android assemble
│   └── dependabot.yml
├── docs/
│   ├── 联调指南.md                    # 起平台仓服务 / 切换 API / 共享包升级注意事项
│   ├── 共享包升级指南.md              # 包升级流程与门禁处理
│   └── android-生成指南.md            # 生成原生工程 + 编译 APK 的完整命令序列
├── scripts/
│   ├── verify-shared-render.mjs       # 共享包导入冒烟 + 基线快照比对（--write 可更新基线）
│   └── check-hygiene.mjs              # 仓库卫生检查（禁本机路径 / 仓库外本地材料引用）
├── src/
│   ├── main.tsx                       # 入口：注入令牌 → 初始化原生插件 → 挂载 React
│   ├── App.tsx                        # Providers（React Query + Router + ErrorBoundary）
│   ├── router.tsx                     # 与 Web 端同构的路由表（hash 路由，WebView 兼容）
│   ├── config/
│   │   ├── env.ts                     # 构建期变量入口（只剩高德 Key）
│   │   └── connection.ts              # ★ 运行时连接配置：地址校验 / 持久化 / 订阅
│   ├── api/
│   │   ├── client.ts                  # HTTP 客户端（baseURL 注入 + 统一错误模型）
│   │   └── types.ts                   # DTO（实体类型直接复用共享包）
│   ├── data/
│   │   ├── repository.ts              # 仓储抽象：RemoteRepository / LocalRepository
│   │   └── fixtures/
│   │       ├── reference-sample.json  # 参考样例（与平台仓逐字节一致，门禁校验 sha256）
│   │       └── seed-profile.json      # 参考行程画像（标题 / 年份 / 人数，两端必须一致）
│   ├── db/local.ts                    # Dexie 本地库（只定义表结构，不预置数据）
│   ├── state/sessionStore.ts          # zustand 会话（持久化到 localStorage）
│   ├── state/useConnection.ts         # 订阅连接变化（useSyncExternalStore）
│   ├── sync/
│   │   ├── outbox.ts                  # 离线队列（Dexie，幂等 + 退避）
│   │   ├── engine.ts                  # 推送 / 拉取（游标按「服务端 + 账号」分区）
│   │   ├── merge.ts                   # ★ 本地账单合并到服务端（成员映射 + 入队）
│   │   └── …
│   ├── lib/
│   │   ├── tripRender.ts              # 渲染桥：调共享包 renderTripHtml + 作用域隔离 + 运行时激活
│   │   ├── cssScope.ts                # 渲染器 CSS 作用域隔离（宿主布局层）
│   │   └── format.ts                  # 日期 / 文本格式化（不算业务量）
│   ├── platform/                      # 平台适配层，唯一允许出现平台差异的地方
│   │   ├── capacitor.ts               # 分享 / 文件 / 状态栏 / 键盘 / 原生偏好
│   │   ├── device.ts                  # 设备信息 + 原生返回键
│   │   ├── storage.ts                 # 同步存储门面（localStorage → 内存兜底）
│   │   └── file.ts                    # 导出（浏览器下载 → 原生分享降级）
│   ├── components/
│   │   ├── AppShell.tsx               # 顶栏 + 内容区
│   │   ├── LocalDataMerge.tsx         # ★ 本地数据合并卡片（远端模式才出现）
│   │   ├── TripHtmlView.tsx           # 共享包渲染产物的挂载点
│   │   ├── MapView.tsx                # 地图占位（容器 + 数据清单，不内嵌 SDK）
│   │   ├── SettlementPanel.tsx        # 结算面板（算法来自共享包 split）
│   │   ├── EmptyState.tsx
│   │   └── ErrorBoundary.tsx
│   ├── pages/
│   │   ├── LoginPage.tsx
│   │   ├── PlanListPage.tsx
│   │   ├── PlanDetailPage.tsx
│   │   ├── ItineraryTab.tsx           # 行程 Tab（100% 共享包渲染）
│   │   ├── ExpenseTab.tsx             # 记账 Tab
│   │   ├── TeamTab.tsx                # 团队 Tab
│   │   ├── ImportPage.tsx             # 导入向导（解析来自共享包 parser）
│   │   ├── SharePage.tsx              # 分享只读页（无记账 Tab、无分享按钮）
│   │   └── NotFoundPage.tsx
│   ├── styles/
│   │   ├── global.css                 # 外壳布局 + ≤900px 竖向堆叠适配
│   │   └── tokens.ts                  # 运行时注入共享包 BASE_TOKENS
│   └── test/
│       ├── setup.ts
│       ├── cross-repo-visual.test.ts  # ★ 跨仓视觉一致性门禁
│       ├── api-client.test.ts
│       ├── connection.test.ts         # ★ 地址校验 / 持久化 / 订阅
│       ├── merge.test.ts              # ★ 本地数据合并
│       ├── login-page.test.tsx        # ★ 登录页两条路径
│       ├── local-repository.test.ts
│       ├── pages.test.tsx
│       ├── router.test.tsx
│       ├── trip-render.test.ts
│       └── __snapshots__/trip-render-reference.html   # ★ 基线快照（在本仓库内）
└── android/                           # Capacitor 生成的原生工程（构建产物已 gitignore）
```

---

## 路由表（与 Web 端同构）

| 路径 | 页面 | 权限 |
|---|---|---|
| `/login` | 登录 | 公开 |
| `/plans` | 计划列表 | 登录 |
| `/plans/:planId` | 计划详情（重定向到 itinerary） | 成员 |
| `/plans/:planId/itinerary` | 行程 Tab | 成员 |
| `/plans/:planId/expenses` | 记账 Tab | 成员 |
| `/plans/:planId/team` | 团队与权限 | 成员 |
| `/plans/:planId/import` | 导入向导 | 成员 |
| `/s/:token` | 分享只读页 | 匿名（token 有效） |
| `*` | 404 | — |

> 客户端使用 **hash 路由**（`createHashRouter`）—— Capacitor 的 WebView 从
> `https://localhost` 加载本地资产，hash 路由在浏览器与 WebView 里行为一致。

---

## 仓库约定

写在最前面，因为这是**每次提交都要自查**的硬性约束：

| 约定 | 说明 |
|---|---|
| **不得出现本机相关内容** | 绝对路径（Windows 盘符形式、Unix 用户主目录形式）、本机用户名 / 主机名、个人目录结构、本机专属运行产物路径 —— 一律禁止。改用**相对路径**、环境变量、`~/.npmrc` 这类用户主目录占位，或显式参数 |
| **不得引用仓库外的本地材料** | 仓库要自解释：clone 下来照着 README 就能跑。文档路径、章节号、需求 / 设计文档的编号引用一律不写；跨仓协作只提**仓库名 + 相对路径 + 环境变量名** |
| **不得复制平台仓的业务逻辑** | 见上文铁律表：契约、算法、渲染器、令牌、解析器全部来自 `@tripatlas/shared` |
| **基线快照不得手改** | `src/test/__snapshots__/trip-render-reference.html` 必须由 `node scripts/verify-shared-render.mjs --write` 从渲染器产出。手改会让跨仓门禁失去意义 |

提交前自检：

```bash
npm run check:hygiene
```

该脚本会扫描 `src` / `scripts` / `docs` / `README.md` / 根配置 / CI，
拦截**绝对路径、用户主目录、本机用户名与工作目录标记、本机时间戳，
以及指向仓库外本地材料的路径、文档章节号引用、旧参考样例文件名**。
CI 里也会跑这一条。

> 脚本里的禁用模式是**运行时由片段拼出来的** —— 因为脚本自己也要被扫描，
> 明文写出来会把自己判为违规。改脚本时请保持这一性质。

---

## 跨仓协作

### 与平台仓的分工

```
平台仓（服务端 + Web 前端）              本仓库（客户端）
├── packages/shared/                   ├── src/pages/…              页面编排
│   └── @tripatlas/shared              ├── src/api/client.ts        HTTP 客户端
│       ├ 契约 / 类型                  ├── src/data/repository.ts   仓储（远端 / 本地）
│       ├ 算法（金额 / 分摊 / 结算）   ├── src/platform/…           平台适配
│       ├ 同源渲染器                   ├── src/lib/tripRender.ts     渲染桥（调用共享包）
│       └ 导入解析器                   └── android/                 Capacitor 原生壳
└── apps/server + apps/web
```

依赖方向**单向**：客户端 → `@tripatlas/shared`。
本仓库**不引用平台仓的任何源文件**，只通过 npm 包消费；也不假定平台仓在磁盘上的位置。

### 跨仓视觉一致性门禁

同一份参考数据在 **Web 端** 与 **移动端** 渲染出的 HTML 必须 **diff = 0**。

```bash
npm run verify:visual        # 单元测试内的门禁（只依赖本仓 + npm 依赖）
npm run verify:cross-repo -- <平台仓根目录>   # 跨仓对拍（仅 CI：两个仓都在时）
```

机制（三层）：

1. **同源** —— 两端都调用 `@tripatlas/shared` 的 `renderTripHtml`；
2. **同参** —— 两端用**同一份**参考样例和**同一组迁移参数**
   （标题 / 年份 / 人数，见 `src/data/fixtures/seed-profile.json`）；
   迁移器的 `year` 缺省值是当前年份，不显式钉死会让结果随系统时间漂移；
3. **基线 + 跨仓对拍** —— 本仓库存档基线快照
   `src/test/__snapshots__/trip-render-reference.html`（**在本仓库内**，单元测试不依赖平台仓）；
   平台仓的 Web 端也存档了同名基线快照，两者由
   `npm run verify:cross-repo -- <平台仓根目录>` **逐字节比对**（CI 阻断项）。

### 共享包升级

共享包**向后兼容最近 2 个次要版本**。升级流程、门禁 diff ≠ 0 的处理、
以及客户端用了哪些公开 API，见 [docs/共享包升级指南.md](docs/共享包升级指南.md)。

---

## 文档

| 文档 | 内容 |
|---|---|
| [docs/联调指南.md](docs/联调指南.md) | 怎么起平台仓的服务端、怎么在本地/生产 API 之间切换、端口口径、常见问题 |
| [docs/共享包升级指南.md](docs/共享包升级指南.md) | 共享包升级流程、兼容承诺、门禁 diff ≠ 0 的处理、客户端用了哪些 API |
| [docs/android-生成指南.md](docs/android-生成指南.md) | 从零生成 Android 原生工程、编译 APK 的环境要求、真机联调要改的两处 |

---

## 当前状态

| 项 | 状态 |
|---|---|
| Capacitor 工程化（配置 / 构建 / CI） | ✅ 完成 |
| 应用壳 + 同构路由表 + 5 类页面 | ✅ 完成 |
| API 客户端 + 本地降级（Dexie + 参考样例） | ✅ 完成 |
| 跨仓视觉一致性门禁（diff = 0） | ✅ 完成（`npm run verify:visual`） |
| Android 原生工程 | ✅ 已生成（`android/`），`cap sync` 通过；**APK 未编译** —— 需 **JDK 21** 与 Android SDK，详见 [docs/android-生成指南.md](docs/android-生成指南.md) |
