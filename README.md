# WebMCP Pilot

[English](README.md) | [简体中文](README.zh-CN.md)

**Your practical AI website copilot in Chrome Side Panel — turn any website into structured W3C WebMCP (`navigator.modelContext` / `document.modelContext`) tools, run one-click extractions, and schedule background page monitors with zero remotely hosted executable code.**

Paired with the [**webmcp-recipes**](https://github.com/2019-02-18/webmcp-recipes) community marketplace.

## Key Features

- **Side Panel AI Copilot**: Chat with the current page using on-device **Chrome Built-in AI (`LanguageModel`)**, local **Ollama**, or any **OpenAI-compatible** API — or use **Tools-Only** mode with no LLM required.
- **Live Reasoning & Streaming**: Real-time collapsible thinking stream with elapsed timer, Markdown tables, syntax-highlighted code blocks, and Dark / Light / System themes.
- **Declarative WebMCP Engine (MV3 Safe)**: Executes pure JSON recipes (`specVersion: "1.0.0"`) locally via a fixed, auditable DOM runner and bridges native `navigator.modelContext` / `document.modelContext` tools.
- **AI Recipe Auto-Generation & One-Click Install**: Ask the copilot to generate a WebMCP recipe from the active page's DOM, inspect the raw JSON, and install it directly into your local registry with one click.
- **Scheduled Monitors & Change Alerts**: Schedule read-only WebMCP tools to monitor pages in the background using `chrome.alarms`, with configurable anti-detection random jitter (`±15%` / `±35%` / `±50%`), randomized post-load delays, optional keyword filtering, and desktop notifications.
- **Slash & Mention Invocation**: Type `/` or `@` in the composer to invoke any active page tool directly, and export structured results as **Markdown** or **CSV**.
- **Local-First Privacy**: Chat history, API keys, custom recipes, and monitor tasks are stored locally in `chrome.storage.local`.

## Development

```bash
pnpm install
pnpm dev          # Start WXT dev server for Chrome
pnpm typecheck    # Run TypeScript check
pnpm test         # Run unit tests
pnpm build        # Production MV3 build (.output/chrome-mv3)
pnpm zip          # Package Chrome Web Store zip (.output/*.zip)
```

## Privacy

See [PRIVACY.md](PRIVACY.md) for full details on permissions and local-first data handling.

## License

MIT
