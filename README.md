<div align="center">
  <img src="public/icons/icon-128.png" alt="WebMCP Pilot Logo" width="88" height="88" />
  <h1>WebMCP Pilot</h1>
  <p>
    <strong>Turn any website into structured W3C WebMCP tools right inside Chrome's Side Panel — with zero remotely hosted executable code.</strong>
  </p>
  <p>
    <strong>English</strong> | <a href="README.zh-CN.md">简体中文</a>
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

## ✨ Why WebMCP Pilot?

As websites begin adopting the W3C **WebMCP** (`navigator.modelContext` / `document.modelContext`) interface, most real-world sites still expose no structured AI tools at all—while injecting remote scripts violates Chrome Manifest V3 rules.

**WebMCP Pilot** solves both sides in one lightweight Chrome Side Panel extension:

| Challenge | How WebMCP Pilot Solves It |
|---|---|
| **Websites lack native WebMCP support** | Declarative JSON **Recipes** adapt any site (`github.com`, `youtube.com`, internal apps, etc.) into `modelContext` tools without modifying the website. |
| **MV3 bans remote executable code** | Recipes contain **zero JavaScript**. Every recipe is validated against a strict allowlist of **13 local DOM actions** and executed by an auditable local runner. |
| **Writing selectors by hand is tedious** | Ask the Side Panel copilot to **auto-generate a WebMCP Recipe** from the active page's DOM, inspect the raw JSON, and install it with one click. |
| **Repetitive page checks waste time** | **Scheduled Monitors** run read-only WebMCP tools in the background via `chrome.alarms` with anti-detection jitter and desktop change notifications. |
| **Vendor lock-in & cloud privacy risk** | Works with on-device **Chrome Built-in AI (`LanguageModel`)**, local **Ollama**, any **OpenAI-compatible** endpoint, or **Tools-Only** mode with zero LLM needed. |

---

## 🚀 Key Features

- **Flexible AI Engine Support**
  - **Chrome Built-in AI (`LanguageModel`)**: Private, zero-cost on-device inference inside Chrome.
  - **Local Ollama & OpenAI-Compatible BYOK**: Connect local models or custom endpoints directly from the browser.
  - **Tools-Only Mode**: Run `@` / `/` WebMCP tools and export data even without configuring any LLM.
- **Live Reasoning & Rich Output**
  - Real-time collapsible **Thinking** panel with elapsed timer, Markdown tables, syntax-highlighted code blocks, and **Dark / Light / System** themes.
  - One-click **Copy**, **Copy Markdown**, and **Export CSV** (with UTF-8 BOM) for extracted tool results.
- **AI Recipe Auto-Generation & Marketplace Sync**
  - Generate `specVersion: "1.0.0"` JSON recipes straight from the current tab, view raw JSON, and click **Install WebMCP** to activate immediately.
  - Sync community recipes from [**webmcp-recipes**](https://github.com/2019-02-18/webmcp-recipes) (with automatic jsDelivr CDN fallback) or subscribe to any custom `registry.json` URL.
- **Native WebMCP Bridge + Human-in-the-Loop Safety**
  - Bridges native `navigator.modelContext` / `document.modelContext` tools and injects a spec-compliant polyfill when pages don't register their own.
  - Mutating tools (`readOnlyHint: false` or `requiresConfirmation: true`) always prompt for user confirmation before altering the page.
- **Scheduled Monitors & Anti-Detection Jitter**
  - Configure custom monitor intervals (minutes), **random interval jitter** (`0%`, `±15%`, `±35%`, `±50%`), randomized post-load wait (`350–1100 ms`), and optional **keyword filters**.
  - Tracks `nextRunAt` and `changeCount`, and triggers `chrome.notifications` desktop alerts on changes.

---

## 🏗️ Architecture

```mermaid
flowchart LR
    SP["Side Panel UI<br/>(Chat · @Tools · Monitors · Settings)"]
    AI["AI Engine<br/>(Chrome AI / Ollama / OpenAI / Tools-Only)"]
    BG["Background Service Worker<br/>(chrome.alarms · Registry Sync · Notifications)"]
    CS["Content Script<br/>(Allowlisted Local DOM Engine)"]
    MW["Main World Bridge<br/>(navigator.modelContext / Polyfill)"]
    REG["webmcp-recipes<br/>(GitHub / jsDelivr JSON Registry)"]

    SP <--> AI
    SP <--> BG
    BG <--> REG
    SP <--> CS
    BG --> CS
    CS <--> MW
```

### Allowlisted Declarative Actions (`lib/schema-validator.ts`)

Every recipe executes strictly through these 13 built-in actions—never `eval()` or remote JS:

`extractText` · `extractAttribute` · `extractTable` · `extractList` · `extractLinks` · `click` · `fill` · `select` · `waitFor` · `scroll` · `pressKey` · `navigate` · `pageInfo`

---

## 📦 Built-in & Community Recipes

Bundled out of the box (plus syncable from [**webmcp-recipes**](https://github.com/2019-02-18/webmcp-recipes)):

- **GitHub** (`github.com`) — Repository overview & README extraction, Issues / PRs listing, GitHub search
- **Hacker News** (`news.ycombinator.com`) — Frontpage stories & discussion comment extraction
- **YouTube** (`youtube.com`) — Video metadata & playback toggle
- **Wikipedia** (`*.wikipedia.org`) — Article lead, infobox table extraction & search

<details>
<summary>Example: Declarative WebMCP Recipe JSON (<code>specVersion: "1.0.0"</code>)</summary>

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

## 🛠️ Quick Start & Development

### Prerequisites
- Node.js `>= 18`
- `pnpm`

### Build & Load in Chrome

```bash
git clone https://github.com/2019-02-18/WebMCP-Pilot.git
cd WebMCP-Pilot
pnpm install
pnpm build
```

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select `.output/chrome-mv3`.
4. Click the **WebMCP Pilot** toolbar icon to open the Side Panel.

### Useful Scripts

```bash
pnpm dev          # Start WXT dev server for Chrome with HMR
pnpm typecheck    # Run strict TypeScript type checks (tsc --noEmit)
pnpm test         # Run unit tests (node --test test/*.test.mjs)
pnpm build        # Build production MV3 extension (.output/chrome-mv3)
pnpm zip          # Package Chrome Web Store zip (.output/webmcp-pilot-1.0.0-chrome.zip)
```

---

## 📁 Project Structure

```text
WebMCP-Pilot/
├── entrypoints/
│   ├── background.ts           # Registry sync, scheduled alarms, change monitors, notifications
│   ├── content.ts              # Isolated-world recipe runner & page context bridge
│   ├── injected.content.ts     # Main-world navigator.modelContext / document.modelContext bridge
│   └── sidepanel/              # Side Panel AI chat, @tool palette, market & monitor settings UI
├── lib/
│   ├── builtin-recipes.ts      # Offline seed recipes (GitHub, HN, YouTube, Wikipedia)
│   ├── local-ai.ts             # Chrome Built-in AI, Ollama, and OpenAI-compatible clients
│   ├── model-context-polyfill.ts
│   ├── recipe-engine.ts        # Safe local DOM step executor
│   ├── schema-validator.ts     # Strict JSON Schema & 13-action allowlist validator
│   ├── markdown-render.ts      # Safe Markdown, table, and syntax-highlighted code renderer
│   ├── result-formatter.ts     # Markdown & CSV exporters
│   ├── storage.ts              # chrome.storage.local persistence layer
│   └── i18n.ts                 # EN / zh-CN localization
├── public/icons/               # Extension icons (16/32/48/128)
├── store-assets/               # Chrome Web Store showcase & promo banners
└── test/                       # Unit tests for engine, validator, i18n, AI & formatters
```

---

## 🔒 Privacy & Security

WebMCP Pilot is **local-first** by design:
- Zero telemetry, zero analytics, and zero third-party tracking SDKs.
- Chat history, installed recipes, scheduled monitors, and API keys never leave `chrome.storage.local` except when your browser calls the AI endpoint or recipe registry URL you configured.
- Read the full policy in [PRIVACY.md](PRIVACY.md) or on the [public privacy repository](https://github.com/2019-02-18/chrome-extensions-privacy/blob/main/WebMCP_Pilot/PRIVACY.md).

---

## 🤝 Related Repositories & License

- **Recipe Marketplace**: [2019-02-18/webmcp-recipes](https://github.com/2019-02-18/webmcp-recipes) — Submit new site recipes via Pull Request!
- **Privacy Policy Host**: [2019-02-18/chrome-extensions-privacy](https://github.com/2019-02-18/chrome-extensions-privacy/blob/main/WebMCP_Pilot/PRIVACY.md)

Licensed under the **MIT License**.
