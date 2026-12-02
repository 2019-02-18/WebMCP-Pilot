export interface WebMCPToolDefinition {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
  execute: (args: Record<string, unknown>, client?: unknown) => Promise<unknown>;
}

export interface ModelContextAPI {
  registerTool: (tool: WebMCPToolDefinition) => void;
  unregisterTool?: (name: string) => void;
  getTools?: () => WebMCPToolDefinition[];
  listTools?: () => WebMCPToolDefinition[];
  executeTool?: (toolOrName: WebMCPToolDefinition | string, args?: unknown) => Promise<unknown>;
  addEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
}

type HostWithModelContext = {
  document: Document & { modelContext?: ModelContextAPI };
  navigator: Navigator & { modelContext?: ModelContextAPI; modelContextTesting?: ModelContextAPI };
};

/**
 * Resolve the browser's native WebMCP API if enabled (Chrome 150+ flag),
 * or install a lightweight, spec-compliant polyfill on `document.modelContext`
 * and `navigator.modelContext` so WebMCP DevTools and local MCP bridges work everywhere.
 */
export function ensureModelContextAPI(): { api: ModelContextAPI; isPolyfill: boolean } {
  const host = globalThis as unknown as HostWithModelContext;

  const existing = host.document?.modelContext ?? host.navigator?.modelContext;
  if (existing && typeof existing.registerTool === 'function') {
    return { api: existing, isPolyfill: false };
  }

  const registry = new Map<string, WebMCPToolDefinition>();
  const eventTarget = new EventTarget();

  const polyfill: ModelContextAPI = {
    registerTool(tool: WebMCPToolDefinition) {
      registry.set(tool.name, tool);
      eventTarget.dispatchEvent(new CustomEvent('toolschanged', { detail: { name: tool.name } }));
    },
    unregisterTool(name: string) {
      if (registry.delete(name)) {
        eventTarget.dispatchEvent(new CustomEvent('toolschanged', { detail: { name } }));
      }
    },
    getTools() {
      return Array.from(registry.values());
    },
    listTools() {
      return Array.from(registry.values());
    },
    async executeTool(toolOrName: WebMCPToolDefinition | string, rawArgs?: unknown) {
      const name = typeof toolOrName === 'string' ? toolOrName : toolOrName.name;
      const tool = registry.get(name);
      if (!tool) {
        throw new Error(`WebMCP tool "${name}" is not registered`);
      }
      const parsed =
        typeof rawArgs === 'string' ? (JSON.parse(rawArgs) as Record<string, unknown>) : ((rawArgs ?? {}) as Record<string, unknown>);
      return await tool.execute(parsed);
    },
    addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      eventTarget.addEventListener(type, listener);
    },
    removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      eventTarget.removeEventListener(type, listener);
    },
  };

  try {
    Object.defineProperty(host.document, 'modelContext', {
      value: polyfill,
      configurable: true,
      enumerable: true,
    });
  } catch {
    host.document.modelContext = polyfill;
  }

  try {
    Object.defineProperty(host.navigator, 'modelContext', {
      value: polyfill,
      configurable: true,
      enumerable: true,
    });
  } catch {
    // Some environments lock navigator properties; document.modelContext remains primary.
  }

  return { api: polyfill, isPolyfill: true };
}
