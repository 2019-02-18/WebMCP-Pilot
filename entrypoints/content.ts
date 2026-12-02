import type { WebMCPRecipe } from '@/lib/types';

const CHANNEL_TO_MAIN = 'WEBMCP_PILOT_TO_MAIN';
const CHANNEL_TO_ISOLATED = 'WEBMCP_PILOT_TO_ISOLATED';

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_start',

  main() {
    const pendingExecutions = new Map<string, (res: { ok: boolean; result?: unknown; error?: string }) => void>();

    async function pushMatchingRecipes(): Promise<void> {
      try {
        const response = (await chrome.runtime.sendMessage({
          type: 'GET_MATCHING_RECIPES',
          url: location.href,
        })) as { recipes?: WebMCPRecipe[] } | undefined;

        if (response?.recipes) {
          window.postMessage(
            {
              type: CHANNEL_TO_MAIN,
              event: 'APPLY_RECIPES',
              recipes: response.recipes,
            },
            '*',
          );
        }
      } catch {
        // Extension context may reload during dev; ignore transient errors.
      }
    }

    window.addEventListener('message', (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data.type !== CHANNEL_TO_ISOLATED) return;

      if (data.event === 'MAIN_READY') {
        void pushMatchingRecipes();
      } else if (data.event === 'TOOL_RESULT' && typeof data.requestId === 'string') {
        const resolver = pendingExecutions.get(data.requestId);
        if (resolver) {
          pendingExecutions.delete(data.requestId);
          resolver({
            ok: Boolean(data.ok),
            result: data.result,
            error: typeof data.error === 'string' ? data.error : undefined,
          });
        }
      } else if (data.event === 'TOOL_AUDIT') {
        void chrome.runtime.sendMessage({
          type: 'RECORD_AUDIT',
          payload: {
            recipeId: String(data.recipeId ?? ''),
            toolName: String(data.toolName ?? ''),
            url: String(data.url ?? location.href),
            status: data.status as 'success' | 'error' | 'denied',
            durationMs: Number(data.durationMs ?? 0),
            error: typeof data.error === 'string' ? data.error : undefined,
          },
        });
      }
    });

    chrome.runtime.onMessage.addListener(
      (message: { type?: string; toolName?: string; args?: Record<string, unknown>; approved?: boolean }, _sender, sendResponse) => {
        if (message?.type === 'REFRESH_RECIPES') {
          void pushMatchingRecipes();
          return false;
        }
        if (message?.type === 'GET_PAGE_CONTEXT') {
          const mainEl = document.querySelector('main, article, [role="main"]') ?? document.body;
          const rawText = (mainEl instanceof HTMLElement ? mainEl.innerText : mainEl?.textContent) ?? '';
          sendResponse({
            title: document.title,
            url: location.href,
            text: rawText.replace(/\s+\n/g, '\n').trim().slice(0, 8000),
          });
          return false;
        }
        if (message?.type === 'EXECUTE_TOOL' && message.toolName) {
          const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          pendingExecutions.set(requestId, sendResponse);
          window.postMessage(
            {
              type: CHANNEL_TO_MAIN,
              event: 'EXECUTE_TOOL',
              requestId,
              toolName: message.toolName,
              args: message.args ?? {},
              approved: Boolean(message.approved),
            },
            '*',
          );
          return true;
        }
        return false;
      },
    );

    void pushMatchingRecipes();
  },
});
