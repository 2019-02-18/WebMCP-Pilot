# Chrome Web Store Submission Guide — WebMCP Pilot

## 1. Single Purpose Description (单一用途说明)
> WebMCP Pilot is a browser side-panel AI assistant that adapts websites into structured, user-controlled WebMCP tools using declarative JSON recipes and on-device or user-configured AI models.

## 2. Permission Justifications (权限申请理由 — 审核必填)

- **`sidePanel`**: Displays the main chat assistant, current-page WebMCP inspector, and settings interface inside Chrome's side panel.
- **`activeTab`**: Reads the active tab's URL and page context when the user opens the side panel or triggers an action.
- **`scripting`**: Injects the bundled local WebMCP runtime (`injected.js` and `content.js`) into tabs that were already open prior to installation/update when the user invokes a tool.
- **`storage`**: Persists user preferences (language, theme, AI provider profiles, chat history, installed declarative recipes, and scheduled monitors) locally via `chrome.storage.local`.
- **`alarms`**: Schedules periodic read-only WebMCP checks configured explicitly by the user.
- **`notifications`**: Notifies the user locally when a scheduled read-only monitor detects a change in extracted page data.
- **`<all_urls>` host permission**: Allows users to run declarative WebMCP adapters and page summarization across arbitrary websites, including custom domains or internal enterprise tools imported by the user.

## 3. Remotely Hosted Code Compliance (无远程代码执行声明)
- **Are you using Remotely Hosted Code?** → Select **No**.
- All JavaScript is bundled inside the extension package (`wxt build`). Community recipes fetched from `raw.githubusercontent.com` / `cdn.jsdelivr.net` are **pure JSON data** validated against a strict allowlist of 13 declarative DOM actions (`schema-validator.ts`), with zero `eval()` or dynamic script execution.

## 4. Privacy Practices (隐私政策声明)
- Zero telemetry, zero analytics, zero third-party tracking.
- Webpage content is only read on explicit user action or user-configured local monitor, and only sent to the AI engine chosen by the user (Chrome on-device AI or user-specified endpoint).
