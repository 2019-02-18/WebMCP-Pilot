# WebMCP Pilot

[English](README.md) | [简体中文](README.zh-CN.md)

**Chrome 侧边栏里的实用网站 AI 副驾驶——无需远程可执行代码，即可将任意网站转换为标准的 W3C WebMCP（`navigator.modelContext` / `document.modelContext`）工具，支持一键提取数据、自动生成配方与后台定时监控。**

配套官方开源工具市场：[**webmcp-recipes**](https://github.com/2019-02-18/webmcp-recipes)。

## 核心功能

- **侧边栏 AI 副驾驶**：支持端侧 **Chrome 内置 AI（`LanguageModel`）**、本地 **Ollama** 或任意 **OpenAI 兼容接口**；也支持免大模型的 **纯工具模式（Tools Only）**。
- **实时思考过程与流式渲染**：支持实时流式思考折叠面板与耗时计时、Markdown 表格、代码高亮，以及深色 / 浅色 / 跟随系统主题。
- **声明式 WebMCP 引擎（符合 MV3 安全规范）**：通过本地固定、可审计的 DOM 执行引擎运行纯 JSON 配方（`specVersion: "1.0.0"`），并自动桥接页面原生 `navigator.modelContext` / `document.modelContext` 工具。
- **AI 生成配方与一键导入**：可根据当前页面 DOM 自动生成 WebMCP 配方 JSON，支持查看原文复制或点击 **导入 WebMCP** 一键安装生效。
- **定时监控与变化通知**：基于 `chrome.alarms` 在后台定时运行只读 WebMCP 工具，支持自定义间隔、**防检测随机抖动（Jitter：`±15%` / `±35%` / `±50%`）**、页面加载后随机延迟、关键词过滤与桌面变化通知。
- **`@` / `/` 快捷调用与导出**：在输入框输入 `@` 或 `/` 即可直接调用当前页面工具，结果支持一键复制 Markdown 或导出 CSV。
- **本地优先隐私保护**：对话记录、API 密钥、自定义配方与定时监控任务全部保存在浏览器本地 `chrome.storage.local`。

## 本地开发

```bash
pnpm install
pnpm dev          # 启动 WXT Chrome 开发调试
pnpm typecheck    # TypeScript 类型检查
pnpm test         # 运行单元测试
pnpm build        # 构建 MV3 生产包 (.output/chrome-mv3)
pnpm zip          # 打包 Chrome 应用商店上传压缩包 (.output/*.zip)
```

## 隐私说明

权限用途与本地数据处理详情请参阅 [PRIVACY.md](PRIVACY.md)。

## 开源协议

MIT
