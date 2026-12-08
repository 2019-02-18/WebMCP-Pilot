<div align="center">
  <img src="public/icons/icon-128.png" alt="WebMCP Pilot Logo" width="88" height="88" />
  <h1>WebMCP Pilot</h1>
  <p>
    <strong>Chrome 侧边栏里的 WebMCP AI 副驾驶 —— 无需远程可执行代码，将任意网站转换为结构化 AI 工具。</strong>
  </p>
  <p>
    <a href="README.md">English</a> | <strong>简体中文</strong>
  </p>
  <p>
    <img src="https://img.shields.io/badge/Chrome-Manifest%20V3-38BDF8?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome Manifest V3" />
    <img src="https://img.shields.io/badge/W3C-WebMCP%20Ready-0EA5E9?style=flat-square" alt="W3C WebMCP Ready" />
    <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5.8" />
    <img src="https://img.shields.io/badge/Built%20with-WXT-111827?style=flat-square" alt="Built with WXT" />
    <a href="https://github.com/2019-02-18/webmcp-recipes"><img src="https://img.shields.io/badge/Market-webmcp--recipes-10B981?style=flat-square" alt="webmcp-recipes" /></a>
    <a href="PRIVACY.md"><img src="https://img.shields.io/badge/Privacy-Local--First-6366F1?style=flat-square" alt="Local-First Privacy" /></a>
  </p>
</div>

<p align="center">
  <img src="store-assets/store-showcase-1280x800.png" alt="WebMCP Pilot Showcase" width="100%" />
</p>

---

## ✨ 为什么需要 WebMCP Pilot？

W3C **WebMCP**（`navigator.modelContext` / `document.modelContext`）正在成为网页与 AI Agent 交互的新标准，但现实中有两个主要障碍：绝大多数网站尚未原生接入 WebMCP，而 Chrome Manifest V3 又严格禁止下载并执行远程脚本。

**WebMCP Pilot** 在 Chrome 侧边栏里同时解决了这两个问题：

| 痛点 | WebMCP Pilot 的解法 |
|---|---|
| **网站没有提供原生 WebMCP** | 通过声明式 JSON **Recipe**，无需修改目标网站，即可为 GitHub、YouTube、内部系统等暴露标准 `modelContext` 工具。 |
| **MV3 严禁远程代码执行** | Recipe 不含任何 JS 代码，仅允许调用白名单内的 **13 个本地固定 DOM 原语**，完全安全可审计。 |
| **手写选择器和配置繁琐** | 直接在侧边栏让 AI **根据当前页面 DOM 生成 Recipe**，查看原始 JSON 并一键导入生效。 |
| **高频盯盘 / 重复查询耗精力** | 内置 **定时监控**，基于 `chrome.alarms` 在后台自动抓取变化，支持防检测随机抖动与桌面通知。 |
| **云端隐私与模型绑定顾虑** | 支持端侧 **Chrome 内置 AI（`LanguageModel`）**、本地 **Ollama**、任意 **OpenAI 兼容接口**，以及零大模型的 **纯工具模式**。 |

---

## 🚀 核心功能

- **多引擎 AI 副驾驶（支持免模型纯工具模式）**
  - **Chrome 内置 AI（`LanguageModel`）**：浏览器端侧本地运行，零 API 费用。
  - **本地 Ollama & OpenAI 兼容接口**：浏览器直连你配置的模型服务，不经过任何中转服务器。
  - **Tools-Only 纯工具模式**：不配置任何大模型，也能在侧边栏通过 `@` / `/` 运行工具并导出结果。
- **实时思考过程与高可读性渲染**
  - 支持实时流式思考折叠面板与耗时计时、Markdown 表格、代码块语法高亮，以及 **深色 / 浅色 / 跟随系统** 主题。
  - 工具结果支持一键 **复制文本**、**复制 Markdown** 或 **导出 CSV**（含 UTF-8 BOM）。
- **AI 生成配方与市场一键同步**
  - 根据当前标签页实时 DOM 生成 `specVersion: "1.0.0"` JSON 配方，支持查看/复制原文并点击 **导入 WebMCP** 一键安装。
  - 配套社区配方市场 [**webmcp-recipes**](https://github.com/2019-02-18/webmcp-recipes)（支持 jsDelivr CDN 自动回退），也支持订阅自定义 `registry.json`。
- **原生 WebMCP 桥接 + 人机确认安全机制**
  - 自动发现页面原生 `navigator.modelContext` / `document.modelContext` 工具，并在无原生支持时注入符合规范的 Polyfill。
  - 涉及页面交互修改的工具（`readOnlyHint: false` 或 `requiresConfirmation: true`）会在执行前弹出确认卡片。
- **后台定时监控与防检测随机抖动**
  - 支持自定义监控网址、只读工具、基础间隔（分钟）、**防检测随机浮动（Jitter：`0%` / `±15%` / `±35%` / `±50%`）**、页面加载后随机延迟（`350–1100 ms`）以及可选 **关键词过滤**。
  - 实时展示下次执行时间（`nextRunAt`）与变化次数（`changeCount`），变化命中时触发 `chrome.notifications` 桌面通知。

---

## 🏗️ 架构概览

```mermaid
flowchart LR
    SP["Side Panel UI<br/>(对话 · @工具 · 定时监控 · 设置)"]
    AI["AI 引擎<br/>(Chrome AI / Ollama / OpenAI / 纯工具)"]
    BG["Background Service Worker<br/>(chrome.alarms · 市场同步 · 桌面通知)"]
    CS["Content Script<br/>(白名单本地 DOM 执行引擎)"]
    MW["Main World 桥接<br/>(navigator.modelContext / Polyfill)"]
    REG["webmcp-recipes<br/>(GitHub / jsDelivr JSON 市场)"]

    SP <--> AI
    SP <--> BG
    BG <--> REG
    SP <--> CS
    BG --> CS
    CS <--> MW
```

### 白名单安全执行原语（`lib/schema-validator.ts`）

所有 Recipe 仅允许使用以下 13 个内置声明式动作，绝不使用 `eval()` 或远程脚本：

`extractText` · `extractAttribute` · `extractTable` · `extractList` · `extractLinks` · `click` · `fill` · `select` · `waitFor` · `scroll` · `pressKey` · `navigate` · `pageInfo`

---

## 📦 开箱即用的内置配方

扩展内置离线种子配方，并可从 [**webmcp-recipes**](https://github.com/2019-02-18/webmcp-recipes) 持续同步更新：

- **GitHub**（`github.com`）— 仓库概览与 README 提取、Issues / PR 列表、站内搜索
- **Hacker News**（`news.ycombinator.com`）— 首页热榜与评论区提取
- **YouTube**（`youtube.com`）— 视频元信息提取与播放切换
- **Wikipedia**（`*.wikipedia.org`）— 词条摘要、Infobox 表格提取与搜索

<details>
<summary>示例：声明式 WebMCP Recipe JSON（<code>specVersion: "1.0.0"</code>）</summary>

```json
{
  "specVersion": "1.0.0",
  "id": "news.ycombinator.com",
  "name": "Hacker News",
  "version": "1.0.0",
  "description": "Extract frontpage stories from Hacker News.",
  "match": { "hosts": ["news.ycombinator.com"] },
  "tools": [
    {
      "name": "hn_list_stories",
      "title": "List Hacker News Stories",
      "description": "Extract story titles and links currently visible on Hacker News.",
      "annotations": { "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true },
      "inputSchema": { "type": "object", "properties": {} },
      "steps": [
        {
          "action": "extractList",
          "selector": "tr.athing",
          "limit": 30,
          "fields": {
            "title": { "selector": "span.titleline > a" },
            "url": { "selector": "span.titleline > a", "attribute": "href" }
          },
          "saveAs": "stories"
        }
      ],
      "output": "{{vars.stories}}"
    }
  ]
}
```

</details>

---

## 🛠️ 快速开始与本地构建

### 环境要求
- Node.js `>= 18`
- `pnpm`

### 从源码构建并在 Chrome 加载

```bash
git clone https://github.com/2019-02-18/WebMCP-Pilot.git
cd WebMCP-Pilot
pnpm install
pnpm build
```

1. 在 Chrome 打开 `chrome://extensions`。
2. 开启右上角 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择 `.output/chrome-mv3`。
4. 点击浏览器工具栏的 **WebMCP Pilot** 图标打开侧边栏即可使用。

### 常用开发命令

```bash
pnpm dev          # 启动 WXT Chrome 开发热更新调试
pnpm typecheck    # TypeScript 严格类型检查 (tsc --noEmit)
pnpm test         # 运行单元测试 (node --test test/*.test.mjs)
pnpm build        # 构建 MV3 生产包 (.output/chrome-mv3)
pnpm zip          # 打包 Chrome 应用商店上传压缩包 (.output/webmcp-pilot-1.0.0-chrome.zip)
```

---

## 📁 目录结构

```text
WebMCP-Pilot/
├── entrypoints/
│   ├── background.ts           # 市场同步、定时闹钟、后台监控、桌面通知
│   ├── content.ts              # 隔离环境 Recipe 执行器与页面上下文提取
│   ├── injected.content.ts     # 主世界 navigator.modelContext / document.modelContext 桥接
│   └── sidepanel/              # 侧边栏 AI 对话、@工具面板、市场与定时监控界面
├── lib/
│   ├── builtin-recipes.ts      # 离线内置配方（GitHub、HN、YouTube、Wikipedia）
│   ├── local-ai.ts             # Chrome 内置 AI、Ollama 与 OpenAI 兼容客户端
│   ├── model-context-polyfill.ts
│   ├── recipe-engine.ts        # 安全本地 DOM 执行引擎
│   ├── schema-validator.ts     # 严格 JSON Schema 与 13 个白名单动作校验器
│   ├── markdown-render.ts      # 安全 Markdown、表格与代码块高亮渲染
│   ├── result-formatter.ts     # Markdown 与 CSV 导出器
│   ├── storage.ts              # chrome.storage.local 本地持久化
│   └── i18n.ts                 # 中英文国际化词条
├── public/icons/               # 扩展图标（16/32/48/128）
├── store-assets/               # Chrome 应用商店展示横幅与推广图
└── test/                       # 引擎、校验器、国际化、AI 与导出单元测试
```

---

## 🔒 隐私与安全

WebMCP Pilot 坚持 **本地优先（Local-First）**：
- 零遥测、零埋点、零第三方统计或广告 SDK。
- 对话历史、已安装配方、定时监控任务与 API 密钥仅保存在本地 `chrome.storage.local`，仅在用户主动配置模型或刷新市场时由浏览器直连目标地址。
- 详情请参阅 [PRIVACY.md](PRIVACY.md) 或 [公开隐私政策页](https://github.com/2019-02-18/chrome-extensions-privacy/blob/main/WebMCP_Pilot/PRIVACY.md)。

---

## 🤝 相关仓库与开源协议

- **社区配方市场**：[2019-02-18/webmcp-recipes](https://github.com/2019-02-18/webmcp-recipes) —— 欢迎提交 PR 贡献更多网站配方！
- **隐私政策仓库**：[2019-02-18/chrome-extensions-privacy](https://github.com/2019-02-18/chrome-extensions-privacy/blob/main/WebMCP_Pilot/PRIVACY.md)

基于 **MIT License** 开源。
