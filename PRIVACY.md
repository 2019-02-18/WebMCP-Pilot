# Privacy Policy — WebMCP Pilot

**Last updated:** December 2, 2026

## Summary

WebMCP Pilot is a local-first Chrome Side Panel extension that turns websites into structured WebMCP tools and runs user-configured AI workflows. It does **not** collect, track, sell, or transmit your personal data or browsing history to the extension developer.

## Data Collection

WebMCP Pilot does **not** collect any personal information, telemetry, analytics, or browsing history.

## Permissions Explained

| Permission | Why it's needed |
|---|---|
| `sidePanel` | To display the WebMCP Pilot assistant, tools, and settings in Chrome's Side Panel |
| `activeTab` | To read the active tab's page context and invoke WebMCP tools on user request |
| `scripting` | To inject content scripts that bridge `navigator.modelContext` / `document.modelContext` and execute declarative JSON recipes locally |
| `storage` | To store user preferences (theme, language), chat sessions, installed recipes, AI configuration, and scheduled monitor tasks locally in `chrome.storage.local` |
| `alarms` | To schedule user-configured background page monitor checks |
| `notifications` | To display desktop alerts when a scheduled monitor detects a page change |
| `<all_urls>` | To run user-enabled WebMCP recipes, page context extraction, and scheduled monitors on websites the user chooses to visit or monitor |

## Data Storage

All user data (chat history, preferences, installed WebMCP recipes, scheduled monitor tasks, and optional API keys) is stored **locally** in your browser via `chrome.storage.local`.

## Network Communication

1. **AI Engines (Optional)**:
   - **Chrome Built-in AI (`LanguageModel`)**: Runs locally on-device.
   - **Ollama / OpenAI-Compatible APIs**: If configured by the user, chat prompts and selected page context are sent directly from your browser to the API endpoint you specified. The extension never routes requests through any developer-operated server.
2. **WebMCP Recipe Market (Optional)**:
   - When you refresh the marketplace or install a recipe, the extension fetches declarative JSON files (`registry.json` and `recipe.json`) from the repository URL you configured (defaulting to the public `webmcp-recipes` GitHub repository and jsDelivr CDN fallback). No external JavaScript is ever downloaded or executed.

## Third-Party Services

WebMCP Pilot does **not** include any third-party analytics, tracking, or advertising SDKs.

## Contact

For privacy questions or bug reports, please open an issue on the [GitHub repository](https://github.com/2019-02-18/WebMCP-Pilot).
