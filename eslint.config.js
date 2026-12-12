// @ts-check
/**
 * 仓库 B（tripatlas/client）的 ESLint 配置（flat config / ESLint 9）。
 *
 * 【为什么要有这份配置】本仓此前只有 `typecheck` + `test` 两道门禁。
 * TypeScript 只做**类型**检查，管不到这些类别的问题：
 *   - 未使用的变量/参数（类型检查不管，靠 lint 抓）；
 *   - React Hooks 依赖数组写错（`useEffect` 少依赖 → 闭包陈旧值）；
 *   - `debugger` 残留、`==` 与 `===` 混用等语义陷阱。
 *
 * 【本仓专属的两条结构性约束】不是靠自觉，是靠工具层：
 *
 * 规则一（地址不硬编码 / 见 src/api/client.ts 文件头「铁律 1」）：
 *   `src/**` 里不得出现 `http://` / `https://` 的**字面量**地址，也不得出现
 *   `localhost` / `127.0.0.1` 字面量 —— base URL 一律来自 `VITE_API_BASE_URL`
 *   （`src/config/env.ts`）。放开这条口子，产品代码里就会散落「本机能跑、
 *   别人机器跑不了」的地址。
 *
 * 规则二（业务算法不得落在本仓 / 见 README「不包含重复业务逻辑」）：
 *   `src/**` 不得 import `@tripatlas/shared` 的**算法内部实现**以外的东西 ——
 *   这条不做静态强制（shared 的公开子路径就是唯一入口），但**禁止**在
 *   `src/lib/` 与 `src/pages/` 里重新实现金额/分摊/结算逻辑：
 *   通过 `no-restricted-imports` 禁止直接引用 `decimal.js` / `big.js` 之类的
 *   第三方金额库，避免出现第二套金额口径。
 */
import js from '@eslint/js';
import tsPlugin from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'android/**',
      'coverage/**',
      // 渲染基线快照是「逐字节对拍」的产物，不能被 lint 规则改写
      'src/test/__snapshots__/**',
    ],
  },

  js.configs.recommended,

  {
    files: ['src/**/*.{ts,tsx}', 'scripts/**/*.mjs', 'vite.config.ts', 'vitest.config.ts'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 2022,
        sourceType: 'module',
        ecmaFeatures: { jsx: true },
      },
      globals: {
        // 浏览器 / WebView 运行时
        window: 'readonly',
        document: 'readonly',
        navigator: 'readonly',
        localStorage: 'readonly',
        fetch: 'readonly',
        console: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        queueMicrotask: 'readonly',
        AbortController: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
        crypto: 'readonly',
        performance: 'readonly',
        indexedDB: 'readonly',
        IDBDatabase: 'readonly',
        Response: 'readonly',
        Request: 'readonly',
        Headers: 'readonly',
        Blob: 'readonly',
        File: 'readonly',
        FileReader: 'readonly',
        FormData: 'readonly',
        HTMLElement: 'readonly',
        HTMLInputElement: 'readonly',
        Event: 'readonly',
        CustomEvent: 'readonly',
        MutationObserver: 'readonly',
        // Node（scripts / 构建配置）
        process: 'readonly',
        Buffer: 'readonly',
        __dirname: 'readonly',
      },
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
      'react-hooks': reactHooks,
    },
    rules: {
      ...tsPlugin.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,

      // 类型检查已经覆盖「类型是否对得上」，这里只留 lint 独有的价值
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      // 与 TS 的检查重复，且对 `.d.ts` 误报多
      'no-undef': 'off',
      'no-unused-vars': 'off',
      // 服务端有结构化日志，客户端允许 console（调试面板会读）
      'no-console': 'off',
      // 语义陷阱：必须用 ===
      eqeqeq: ['error', 'smart'],
      'no-debugger': 'error',
      'no-var': 'error',
      'prefer-const': 'error',
      'no-throw-literal': 'error',
    },
  },

  {
    // ── 规则一：产品代码里不得出现硬编码地址 ─────────────────────
    files: ['src/**/*.{ts,tsx}'],
    // 三个**有正当理由**的豁免，其余一律不许出现字面量地址：
    //   - src/config/env.ts / apiBaseUrl.ts：本身就是「地址合法性校验」的实现，
    //     必须把 localhost / 127.0.0.1 等写死才能做白名单判断；
    //   - src/components/MapView.tsx：注入的是高德 SDK 的**厂商固定地址**
    //     （https://webapi.amap.com/maps），不是本产品的 API base URL，
    //     由 D19.1「薄封装组件直接调用高德 API」明确要求。
    ignores: [
      'src/test/**',
      'src/config/env.ts',
      'src/config/apiBaseUrl.ts',
      'src/components/MapView.tsx',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "Literal[value=/^https?:\\/\\//]",
          message:
            '禁止硬编码 http(s) 地址：base URL 一律来自 VITE_API_BASE_URL（见 src/config/env.ts）。',
        },
        {
          selector: "Literal[value=/^(localhost|127\\.0\\.0\\.1)(:|$)/]",
          message:
            '禁止硬编码本机地址：base URL 一律来自 VITE_API_BASE_URL（见 src/config/env.ts）。',
        },
        {
          selector: "TemplateElement[value.raw=/^https?:\\/\\//]",
          message:
            '禁止硬编码 http(s) 地址：base URL 一律来自 VITE_API_BASE_URL（见 src/config/env.ts）。',
        },
      ],
    },
  },

  {
    // ── 规则二：不得引入第二套金额实现 ───────────────────────────
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'decimal.js',
              message: '金额一律用 @tripatlas/shared 的整数分算法，不要引入第二套金额实现。',
            },
            {
              name: 'big.js',
              message: '金额一律用 @tripatlas/shared 的整数分算法，不要引入第二套金额实现。',
            },
            {
              name: 'bignumber.js',
              message: '金额一律用 @tripatlas/shared 的整数分算法，不要引入第二套金额实现。',
            },
          ],
        },
      ],
    },
  },

  {
    // 测试文件放宽：允许 any 造边界数据、允许直接断言
    files: ['src/test/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
];
