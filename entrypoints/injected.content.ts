import { ensureModelContextAPI } from '@/lib/model-context-polyfill';
import { executeRecipeTool } from '@/lib/recipe-engine';
import { isToolReadOnly } from '@/lib/schema-validator';
import type { WebMCPRecipe } from '@/lib/types';

const CHANNEL_TO_MAIN = 'WEBMCP_PILOT_TO_MAIN';
const CHANNEL_TO_ISOLATED = 'WEBMCP_PILOT_TO_ISOLATED';

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_start',
  world: 'MAIN',

  main() {
    const win = window as unknown as { __WEBMCP_PILOT_CLEANUP__?: () => void };
    win.__WEBMCP_PILOT_CLEANUP__?.();

    const { api, isPolyfill } = ensureModelContextAPI();
    const registeredToolNames = new Set<string>();
    const localExecutors = new Map<string, (args: Record<string, unknown>, preApproved?: boolean) => Promise<unknown>>();

    function syncRecipes(recipes: WebMCPRecipe[]): void {
      if (typeof api.unregisterTool === 'function') {
        for (const name of registeredToolNames) {
          api.unregisterTool(name);
        }
      }
      registeredToolNames.clear();
      localExecutors.clear();

      for (const recipe of recipes) {
        for (const tool of recipe.tools) {
          registeredToolNames.add(tool.name);
          const executeFn = async (args: Record<string, unknown>, preApproved = false) => {
            const startedAt = performance.now();
            const readOnly = isToolReadOnly(tool);

            if (!readOnly && !preApproved) {
              const approved = window.confirm(
                `[WebMCP Pilot]\nAllow action "${tool.title ?? tool.name}" on ${location.hostname}?\n\nArguments: ${JSON.stringify(args ?? {})}`,
              );
              if (!approved) {
                postAudit({
                  recipeId: recipe.id,
                  toolName: tool.name,
                  status: 'denied',
                  durationMs: Math.round(performance.now() - startedAt),
                  error: 'User denied mutating action',
                });
                throw new Error(`User denied execution of "${tool.name}"`);
              }
            }

            try {
              const result = await executeRecipeTool(tool, args ?? {});
              postAudit({
                recipeId: recipe.id,
                toolName: tool.name,
                status: 'success',
                durationMs: Math.round(performance.now() - startedAt),
              });
              return result;
            } catch (err) {
              const message = err instanceof Error ? err.message : String(err);
              postAudit({
                recipeId: recipe.id,
                toolName: tool.name,
                status: 'error',
                durationMs: Math.round(performance.now() - startedAt),
                error: message,
              });
              throw err;
            }
          };

          localExecutors.set(tool.name, executeFn);
          api.registerTool({
            name: tool.name,
            title: tool.title ?? tool.name,
            description: `[WebMCP Pilot · ${recipe.name}] ${tool.description}`,
            inputSchema: tool.inputSchema as unknown as Record<string, unknown>,
            annotations: {
              ...(tool.annotations ?? {}),
              pilotRecipeId: recipe.id,
              pilotRecipeVersion: recipe.version,
            },
            execute: (args: Record<string, unknown>) => executeFn(args, false),
          });
        }
      }

      window.postMessage(
        {
          type: CHANNEL_TO_ISOLATED,
          event: 'RECIPES_REGISTERED',
          toolCount: registeredToolNames.size,
          isPolyfill,
        },
        '*',
      );
    }

    function postAudit(payload: {
      recipeId: string;
      toolName: string;
      status: 'success' | 'error' | 'denied';
      durationMs: number;
      error?: string;
    }): void {
      window.postMessage(
        {
          type: CHANNEL_TO_ISOLATED,
          event: 'TOOL_AUDIT',
          url: location.href,
          ...payload,
        },
        '*',
      );
    }

    const onMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data as {
        type?: string;
        event?: string;
        recipes?: WebMCPRecipe[];
        requestId?: string;
        toolName?: string;
        args?: Record<string, unknown>;
        approved?: boolean;
      } | null;
      if (!data || data.type !== CHANNEL_TO_MAIN) return;
      if (data.event === 'APPLY_RECIPES' && Array.isArray(data.recipes)) {
        syncRecipes(data.recipes);
      } else if (data.event === 'EXECUTE_TOOL' && data.requestId && data.toolName) {
        const exec = localExecutors.get(data.toolName);
        if (!exec) {
          window.postMessage(
            {
              type: CHANNEL_TO_ISOLATED,
              event: 'TOOL_RESULT',
              requestId: data.requestId,
              ok: false,
              error: `Tool "${data.toolName}" is not active on this page`,
            },
            '*',
          );
          return;
        }
        void exec(data.args ?? {}, Boolean(data.approved))
          .then((result) => {
            window.postMessage(
              {
                type: CHANNEL_TO_ISOLATED,
                event: 'TOOL_RESULT',
                requestId: data.requestId,
                ok: true,
                result,
              },
              '*',
            );
          })
          .catch((err) => {
            window.postMessage(
              {
                type: CHANNEL_TO_ISOLATED,
                event: 'TOOL_RESULT',
                requestId: data.requestId,
                ok: false,
                error: err instanceof Error ? err.message : String(err),
              },
              '*',
            );
          });
      }
    };

    window.addEventListener('message', onMessage);
    win.__WEBMCP_PILOT_CLEANUP__ = () => window.removeEventListener('message', onMessage);

    window.postMessage({ type: CHANNEL_TO_ISOLATED, event: 'MAIN_READY' }, '*');
  },
});
