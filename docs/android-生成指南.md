# Android 工程生成指南

> [!IMPORTANT]
> **本仓库已停止开发与维护，不再接受新功能、修复或发布。** 所有后续开发已迁移至单仓库
> [tripatlas/tripatlas](https://github.com/tripatlas/tripatlas)：移动端 → `apps/mobile`，
> Web → `apps/web`，服务端 → `apps/server`，共享包 → `packages/core` / `packages/local-data` / `packages/ui`。
> 本仓库的 CI、发布与依赖更新流程均已停用；以下为历史资料，仅存档参考，不再更新。

> 本仓库**已经**用 Capacitor 8 生成了 `android/` 原生工程（`npx cap add android` 成功）。
> 本文记录：**从零复现**的完整命令序列、**编译 APK** 的环境要求，
> 以及本机当前的实际状态。

---

## 1. 当前状态（实测）

| 项 | 状态 | 说明 |
|---|---|---|
| `android/` 原生工程 | ✅ **已生成** | `npx cap add android` 成功（Capacitor CLI 8.7.1） |
| `cap sync android` | ✅ **成功** | web 资产 + 6 个插件配置已同步 |
| `android/app/src/main/assets/public/` | ✅ 已同步 | Vite 产物已复制进原生工程 |
| **debug APK 编译** | ❌ **未完成** | 本机 **JDK 8** + **无 Android SDK**，Gradle 拒绝构建（需 JDK 21，见 §2.1） |
| `docs/android-生成指南.md` | ✅ 已交付 | 即本文 |

### 1.1 APK 编译失败的真实报错

```
$ cd android && ./gradlew assembleDebug --no-daemon
FAILURE: Build failed with an exception.
* What went wrong:
A problem occurred configuring root project 'android'.
> Could not resolve all artifacts for configuration 'classpath'.
   > Could not resolve com.android.tools.build:gradle:8.13.0.
     > Dependency requires at least JVM runtime version 11. This build uses a Java 8 JVM.
```

本机环境：

```
$ java -version
java version "1.8.0_513"          ← 本机只有 JDK 8；Capacitor 8 需要 JDK 21（见 §2.1）
$ echo $ANDROID_HOME                ← 空；ANDROID_SDK_ROOT 亦为空
```

> 结论：**Android 原生工程已生成且可同步**，缺的只是「本机的 JDK 21 与 Android SDK」这一层
> 构建环境，不是工程本身的问题。下面的命令序列在一台具备该环境的机器上可直接产出 APK。

---

## 2. 环境准备

| 项 | 要求 | Windows 安装建议 |
|---|---|---|
| JDK | **21**（见下方「为什么是 21」） | Temurin JDK 21，设置 `JAVA_HOME` 指向它 |
| Android SDK | Platform **35**、Build-Tools **35.0.0**、Platform-Tools | Android Studio → SDK Manager |
| `ANDROID_HOME` | 指向 SDK 根目录 | `setx ANDROID_HOME "%LOCALAPPDATA%\Android\Sdk"` |
| Node | ≥ 22 | — |

### 2.1 为什么必须是 JDK 21（不是 17，也不是 25）

| JDK | 结论 | 原因 |
|---|---|---|
| **21** | ✅ **推荐** | Gradle 8.14.3 的运行时用它；Capacitor 插件的 `build.gradle` 声明了 `java.toolchain.languageVersion = 21`，toolchain 也由它满足 |
| 17 | ⚠️ 能跑 Gradle，但**编译失败** | 缺少 21 toolchain → Gradle 找不到满足 `languageVersion = 21` 的 JDK，报 toolchain 缺失 |
| 25 | ❌ **Gradle 直接拒绝** | Gradle 8.14.3 不支持 Java 25 的 class file version 69，报 `Unsupported class file major version 69` |

### 2.2 SDK 路径从哪来

Android SDK 的位置由 **环境变量 `ANDROID_HOME`**（或 `ANDROID_SDK_ROOT`）指定；
若两者都没设，Gradle 会回退读 **`android/local.properties`** 里的 `sdk.dir=…`。
两者都缺就会报 `SDK location not found`。

> `android/local.properties` 含本机路径，**不入库**（已被 `.gitignore` 覆盖）。

检查：

```bash
java -version                 # 必须能跑 Gradle 8.14.3（见下方说明）
echo $ANDROID_HOME            # 必须非空
sdkmanager --list             # 必须能看到 platforms;android-35
```

---

## 3. 从零生成原生工程（完整命令序列）

```bash
# ── 0) 进入本仓库根目录（即本 README 所在目录） ───────────────
cd tripatlas-client

# ── 1) 安装依赖（共享包走 file: 指向平台仓） ──────────────────
npm install

# ── 2) （可选）若要指向未发布的本地共享包 ────────────────────
#     默认从 GitHub Packages 安装共享包，无需此步；
#     需要本地构建产物时，在平台仓里构建，再回本仓库执行：
#     npm run link:shared -- <平台仓>/packages/shared

# ── 3) 类型检查 + 测试 + 构建 web 资产 ──────────────────────
npm run typecheck
npm test
npm run build                  # 产出 dist/（webDir）

# ── 4) 生成 Android 工程（仅首次） ───────────────────────────
npx cap add android

# ── 5) 同步 web 资产与插件 ───────────────────────────────────
npx cap sync android

# ── 6) 编译 debug APK ───────────────────────────────────────
cd android
chmod +x gradlew          # Windows Git Bash 需执行一次
./gradlew assembleDebug --no-daemon

# APK 产出位置：
#   android/app/build/outputs/apk/debug/app-debug.apk
```

### 3.1 npm scripts 快捷方式

| 命令 | 等价于 |
|---|---|
| `npm run cap:sync` | `npm run build && cap sync android` |
| `npm run cap:open:android` | `cap open android`（用 Android Studio 打开） |
| `npm run android:assemble` | `npm run cap:sync && cd android && ./gradlew assembleDebug` |

### 3.2 真机安装

```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

或用 Android Studio：`npx cap open android` → Run。

---

## 4. 真机联调需要改的两处

### 4.1 允许明文 HTTP（仅 debug）—— **已落地，无需手工改**

客户端 `capacitor.config.ts` 用的是 `androidScheme: 'https'`（与浏览器同源行为一致），
因此访问 `http://<局域网IP>:8080` 会被 Android 的明文流量策略拦截
（表现为「桌面浏览器正常、真机 WebView 里 fetch 直接失败」）。

本仓库已按 **debug 源码集**落地，`git clone` 即有、无需任何手工编辑：

| 文件 | 作用 |
|---|---|
| `android/app/src/debug/AndroidManifest.xml` | 只在 debug 构建里给 `<application>` 加 `android:networkSecurityConfig` |
| `android/app/src/debug/res/xml/network_security_config.xml` | debug 包放开明文（`base-config cleartextTrafficPermitted="true"`） |

**为什么不放 `src/main`**：放 `src/main` 会让 **release 包也放开明文**，
等于为了联调便利把生产安全基线拉低。放 `src/debug` 后 release 构建**不合并**这两个文件，
生产包保持 targetSdk 36 的默认行为（禁止明文 HTTP）。

**为什么 debug 用 `base-config` 全放开、而不是列 domain**：局域网 IP 段无法用 domain 通配
（`network-security-config` 的 `<domain>` 只接受具体域名/IP，**不支持 CIDR**），
而联调地址随人随网变化，逐个列举不现实。

> ⚠️ **`npx cap add android` 重建工程会覆盖 `src/debug`** —— 重建后需重新落地这两个文件。
> `npx cap sync` 不会删除它们。
>
> ⚠️ 生产若确需为某个**固定内网域名**放开明文，应在 `src/main` 下另建配置文件并
> **只列具体 `<domain>`**，不要复用 debug 的 base-config 策略。

### 4.2 服务端放行来源

服务端跨域白名单的环境变量是 **`CORS_ORIGINS`**（逗号分隔，空 = 不允许任何跨域来源）：

```bash
# 平台仓 apps/server 目录（先 npm run build）
CORS_ORIGINS="capacitor://localhost,https://localhost" PORT=8080 npm start
```

服务端监听地址由 `HOST` 控制，**默认已是 `0.0.0.0`**，局域网内真机可直接访问，
无需额外开关（旧版本文档里的 `TRIP_DEV_ALLOW_LAN` / `TRIP_ALLOWED_ORIGINS`
**在服务端并不存在**，已更正）。

> Android WebView 里 `origin` 是 `https://localhost`（`androidScheme: 'https'`），
> 因此白名单里必须含 `https://localhost`；`capacitor://localhost` 是 iOS 侧的 origin，一并放上更省事。

---

## 5. 目录里哪些该入库 / 哪些不入库

`android/` 目录**大部分入库**（原生工程源码），只有构建产物与生成文件不入库。
`android/.gitignore`（Capacitor 生成时自带）已覆盖：

| 不入库 | 原因 |
|---|---|
| `android/app/src/main/assets/public/` | Vite 构建产物，由 `cap sync` 生成 |
| `android/app/src/main/assets/capacitor.config.json` | 由 `cap sync` 生成 |
| `android/app/src/main/assets/capacitor.plugins.json` | 由 `cap sync` 生成 |
| `android/app/build/`、`android/build/`、`android/.gradle/` | 构建产物 |
| `android/local.properties` | 本机 SDK 路径 |
| `android/capacitor-cordova-android-plugins/` | Cordova 兼容层（无 Cordova 插件时为空） |

仓库根 `.gitignore` 也已追加同名规则作为兜底。

---

## 6. 常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| `Dependency requires at least JVM runtime version 11` | JDK 太旧 | 装 JDK 21 并更新 `JAVA_HOME` |
| `Unsupported class file major version 69` | 用了 JDK 25（Gradle 8.14.3 不支持） | 换回 **JDK 21** |
| 缺少 `java.toolchain.languageVersion = 21` | 只装了 JDK 17 | 装 **JDK 21**（插件 toolchain 要求） |
| `SDK location not found` | `ANDROID_HOME` 未设 | 设置环境变量；或生成 `android/local.properties`：`sdk.dir=<SDK 路径>` |
| `Failed to install the Android SDK` | SDK 组件缺失 | SDK Manager 装 Platform 35 + Build-Tools 35.0.0 |
| 装上 App 后白屏 | `webDir` 没有产物 | 先 `npm run build` 再 `npx cap sync android` |
| App 里 404 / 资源加载失败 | `base` 不是相对路径 | `vite.config.ts` 已设 `base: './'`，不要改回 `/` |
| 真机连不上后端 | 明文流量被拦 | 见第 4 节 |

---

## 7. 与共享包的关系（重要）

> **Android 工程不包含任何业务逻辑。**
> 编译进 APK 的 web 资产里，行程 HTML 由 `@tripatlas/shared` 的 `renderTripHtml` 生成；
> 共享包升级后需要重新 `npm run build && npx cap sync android` 才会更新到 APK 里。
>
> `cap sync` 只是**复制** `dist/` 到原生工程，不修改共享包，也不修改平台仓。

---

## 8. 版本号与签名（升级安装的关键）

### 8.1 版本号只有一个来源：`package.json`

`android/app/build.gradle` 在构建时读取仓库根目录 `package.json` 的 `version`：

- `versionName` = `package.json` 的版本字符串（如 `0.2.4`）；
- `versionCode` = 按 `major*10000 + minor*100 + patch` 计算（`0.2.4` → `204`）。

**不要再手写这两个值。** 历史上这里写死 `1` / `1.0`，而 npm 包与 tag 已发到 `0.2.x`：
Android 只按 `versionCode` 判断是否为新版本，同为 `1` 会被当成同一个包，设置里永远显示 `1.0`。
发布工作流校验 tag 与 `package.json` 一致，现在构建脚本也从同一处取值，三处不会再漂移。

原 CI 与发布工作流各有一道断言（`./gradlew :app:printApkVersion`），确认包内版本确实等于 `package.json`（相关旧工作流已停用）。

### 8.2 固定 debug 证书：本地与 CI 必须同一把钥匙

`android/app/debug.keystore` 已入库，并在 `signingConfigs.debug` 中显式引用。

- 该证书是 **debug 证书**（别名 `androiddebugkey`、密码 `android`，Android SDK 的公开默认值），**不是发布密钥**；
- 不显式指定的话，每台机器 / 每个 GitHub Actions runner 首次构建时各生成一份 debug 证书 →
  同一个 `com.tripatlas.client` 包名两次构建的签名不同 → Android 报
  `INSTALL_FAILED_UPDATE_INCOMPATIBLE`（"签名不一致"），只能先卸载；
- 迁移前本地、CI、Release 产物都用仓库里这一份，`adb install -r` 可直接覆盖升级，**用户数据保留**（旧 CI/Release 流程已停用）。

> ⚠️ 一次性过渡：在此修复之前从 GitHub Release 安装的旧包，用的是当时 runner 临时生成的证书，
> 其私钥已经随 runner 销毁、**无法继承**。从那些版本升级到 `0.2.4` 仍需先卸载一次；
> 之后同证书覆盖安装即可保留数据。

### 8.3 为什么发布产物仍是 debug 包

release 构建刻意不配签名，也不合并 `src/debug` 的明文流量白名单；而客户端主路径是
「登录页填 `http://<局域网IP>:8080`」，targetSdk 36 的 release 包默认禁止明文 HTTP，会连不上服务端。
因此发布沿用 debug 包；WebView 远程调试由 `capacitor.config.ts` 的 fail-closed 开关（`CAP_DEBUG=1` 才开）
与 CI 断言双重保证关闭。将来若改用 release 包，需先解决明文策略（例如全量 HTTPS 反代）。
