import type { RecipeTool } from './types';

export type AIMode = 'auto' | 'chrome-builtin' | 'local-openai';

export interface ModelProfile {
  id: string;
  name: string;
  mode: AIMode;
  endpoint: string;
  model: string;
  models?: string[];
  apiKey: string;
}

export interface LocalAIConfig {
  mode: AIMode;
  endpoint: string;
  model: string;
  apiKey: string;
  profiles?: ModelProfile[];
  activeProfileId?: string;
}

export const DEFAULT_MODEL_PROFILES: ModelProfile[] = [
  {
    id: 'profile-chrome',
    name: 'Chrome Built-in AI',
    mode: 'chrome-builtin',
    endpoint: '',
    model: 'gemini-nano',
    models: ['gemini-nano'],
    apiKey: '',
  },
  {
    id: 'profile-ollama',
    name: 'Ollama (Local)',
    mode: 'local-openai',
    endpoint: 'http://localhost:11434/v1/chat/completions',
    model: 'qwen2.5:7b',
    models: ['qwen2.5:7b'],
    apiKey: '',
  },
];

export const DEFAULT_AI_CONFIG: LocalAIConfig = {
  mode: 'auto',
  endpoint: 'http://localhost:11434/v1/chat/completions',
  model: 'qwen2.5:7b',
  apiKey: '',
  profiles: DEFAULT_MODEL_PROFILES,
  activeProfileId: 'profile-chrome',
};

export function normalizeModelsEndpoint(rawUrl: string): string {
  const chatUrl = normalizeChatEndpoint(rawUrl);
  if (!chatUrl) return '';
  return chatUrl.replace(/\/chat\/completions$/, '/models');
}

/** Fetch available model IDs from an OpenAI-compatible `/v1/models` endpoint. */
export async function fetchAvailableModels(rawEndpoint: string, apiKey: string): Promise<string[]> {
  const modelsUrl = normalizeModelsEndpoint(rawEndpoint);
  if (!modelsUrl) throw new Error('Endpoint URL is required');
  const headers: Record<string, string> = {};
  if (apiKey.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }
  const res = await fetch(modelsUrl, { method: 'GET', headers });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const payload = (await res.json()) as { data?: Array<{ id?: string }> };
  const ids = (payload.data ?? [])
    .map((item) => item.id?.trim() ?? '')
    .filter(Boolean);
  return Array.from(new Set(ids));
}

export function getActiveAIConfig(config: LocalAIConfig): LocalAIConfig {
  const profiles = config.profiles ?? [];
  const active = profiles.find((p) => p.id === config.activeProfileId);
  if (!active) return config;
  return {
    ...config,
    mode: active.mode,
    endpoint: active.endpoint,
    model: active.model,
    apiKey: active.apiKey,
  };
}

/**
 * Normalize user-entered OpenAI-compatible URLs so base URLs like
 * `https://api.deepseek.com` or `https://api.openai.com/v1` work automatically.
 */
export function normalizeChatEndpoint(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (trimmed.endsWith('/chat/completions')) return trimmed;
  if (/\/v\d+(beta)?(\/openai)?$/i.test(trimmed)) {
    return `${trimmed}/chat/completions`;
  }
  return `${trimmed}/v1/chat/completions`;
}

interface BuiltInLanguageModelSession {
  prompt: (input: string, options?: { signal?: AbortSignal }) => Promise<string>;
  promptStreaming?: (input: string, options?: { signal?: AbortSignal }) => AsyncIterable<string>;
  destroy?: () => void;
}

interface BuiltInLanguageModelFactory {
  availability?: (options?: { expectedOutputs?: Array<{ type: 'text'; languages: string[] }> }) => Promise<string>;
  capabilities?: () => Promise<{ available?: string }>;
  create: (options?: {
    systemPrompt?: string;
    expectedOutputs?: Array<{ type: 'text'; languages: string[] }>;
  }) => Promise<BuiltInLanguageModelSession>;
}

const BUILTIN_OUTPUT_LANGS = [{ type: 'text' as const, languages: ['en'] }];

type GlobalWithBuiltInAI = {
  LanguageModel?: BuiltInLanguageModelFactory;
  ai?: { languageModel?: BuiltInLanguageModelFactory };
};

function getBuiltInFactory(): BuiltInLanguageModelFactory | null {
  const host = globalThis as unknown as GlobalWithBuiltInAI;
  return host.LanguageModel ?? host.ai?.languageModel ?? null;
}

/** Check if Chrome's on-device Gemini Nano Prompt API is available. */
export async function isChromeBuiltInAIAvailable(): Promise<boolean> {
  const factory = getBuiltInFactory();
  if (!factory || typeof factory.create !== 'function') return false;
  try {
    if (typeof factory.availability === 'function') {
      const status = await factory.availability({ expectedOutputs: BUILTIN_OUTPUT_LANGS });
      return status === 'available' || status === 'readily' || status === 'downloadable' || status === 'after-download';
    }
    if (typeof factory.capabilities === 'function') {
      const caps = await factory.capabilities();
      return caps?.available === 'readily' || caps?.available === 'after-download';
    }
    return true;
  } catch {
    return false;
  }
}

async function createBuiltInSession(
  factory: BuiltInLanguageModelFactory,
  systemPrompt: string,
): Promise<BuiltInLanguageModelSession> {
  try {
    return await factory.create({ systemPrompt, expectedOutputs: BUILTIN_OUTPUT_LANGS });
  } catch {
    return await factory.create({ systemPrompt });
  }
}

async function promptChromeBuiltIn(systemPrompt: string, userPrompt: string): Promise<string> {
  const factory = getBuiltInFactory();
  if (!factory) throw new Error('Chrome Built-in AI is not available');
  const session = await createBuiltInSession(factory, systemPrompt);
  try {
    return await session.prompt(userPrompt);
  } finally {
    session.destroy?.();
  }
}

async function promptLocalOpenAI(
  config: LocalAIConfig,
  systemPrompt: string,
  userPrompt: string,
): Promise<string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.apiKey.trim()) {
    headers.Authorization = `Bearer ${config.apiKey.trim()}`;
  }

  const endpoint = normalizeChatEndpoint(config.endpoint);
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: config.model.trim() || 'qwen2.5:7b',
      temperature: 0.2,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });

  if (!res.ok) {
    throw new Error(`Local LLM HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('Empty response from local LLM');
  return content;
}

export async function detectActiveProvider(
  config: LocalAIConfig,
): Promise<'chrome-builtin' | 'local-openai' | 'none'> {
  if (config.mode === 'chrome-builtin') {
    return (await isChromeBuiltInAIAvailable()) ? 'chrome-builtin' : 'none';
  }
  if (config.mode === 'local-openai') {
    return config.endpoint.trim() ? 'local-openai' : 'none';
  }
  if (await isChromeBuiltInAIAvailable()) return 'chrome-builtin';
  if (config.endpoint.trim()) return 'local-openai';
  return 'none';
}

export async function runLocalPrompt(
  config: LocalAIConfig,
  systemPrompt: string,
  userPrompt: string,
): Promise<{ text: string; provider: 'chrome-builtin' | 'local-openai' }> {
  if (config.mode === 'chrome-builtin') {
    return { text: await promptChromeBuiltIn(systemPrompt, userPrompt), provider: 'chrome-builtin' };
  }
  if (config.mode === 'local-openai') {
    return { text: await promptLocalOpenAI(config, systemPrompt, userPrompt), provider: 'local-openai' };
  }

  if (await isChromeBuiltInAIAvailable()) {
    try {
      return { text: await promptChromeBuiltIn(systemPrompt, userPrompt), provider: 'chrome-builtin' };
    } catch {
      // Fall through to local OpenAI-compatible endpoint if configured.
    }
  }
  return { text: await promptLocalOpenAI(config, systemPrompt, userPrompt), provider: 'local-openai' };
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export function getContextCharBudget(provider: 'chrome-builtin' | 'local-openai' | 'none'): number {
  return provider === 'chrome-builtin' ? 2400 : 7500;
}

export async function streamLocalPrompt(
  config: LocalAIConfig,
  systemPrompt: string,
  userPrompt: string,
  onChunk: (fullTextSoFar: string, reasoningSoFar?: string) => void,
  signal?: AbortSignal,
  history: ChatTurn[] = [],
): Promise<{ text: string; reasoning?: string; provider: 'chrome-builtin' | 'local-openai' }> {
  const tryChrome = async (): Promise<{ text: string; provider: 'chrome-builtin' }> => {
    const factory = getBuiltInFactory();
    if (!factory) throw new Error('Chrome Built-in AI is not available');
    const session = await createBuiltInSession(factory, systemPrompt);
    const compactHistory =
      history.length > 0
        ? `Previous turns:\n${history
            .slice(-4)
            .map((m) => `${m.role}: ${m.content.slice(0, 300)}`)
            .join('\n')}\n\n`
        : '';
    const promptWithHistory = `${compactHistory}${userPrompt}`;
    try {
      if (typeof session.promptStreaming === 'function') {
        let accumulated = '';
        for await (const chunk of session.promptStreaming(promptWithHistory, { signal })) {
          accumulated = chunk.startsWith(accumulated) ? chunk : accumulated + chunk;
          onChunk(accumulated);
        }
        return { text: accumulated, provider: 'chrome-builtin' };
      }
      const text = await session.prompt(promptWithHistory, { signal });
      onChunk(text);
      return { text, provider: 'chrome-builtin' };
    } finally {
      session.destroy?.();
    }
  };

  const tryLocalOpenAI = async (): Promise<{ text: string; reasoning?: string; provider: 'local-openai' }> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (config.apiKey.trim()) {
      headers.Authorization = `Bearer ${config.apiKey.trim()}`;
    }

    const endpoint = normalizeChatEndpoint(config.endpoint);
    const messages = [
      { role: 'system', content: systemPrompt },
      ...history.slice(-10).map((m) => ({ role: m.role, content: m.content })),
      { role: 'user', content: userPrompt },
    ];
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({
        model: config.model.trim() || 'qwen2.5:7b',
        temperature: 0.2,
        stream: true,
        messages,
      }),
    });

    if (!res.ok) throw new Error(`Local LLM HTTP ${res.status}`);
    if (!res.body) {
      const text = await promptLocalOpenAI(config, systemPrompt, userPrompt);
      onChunk(text);
      return { text, provider: 'local-openai' };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let accumulated = '';
    let reasoningAcc = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{
              delta?: { content?: string; reasoning_content?: string };
              message?: { content?: string; reasoning_content?: string };
            }>;
          };
          const reasoningDelta =
            parsed.choices?.[0]?.delta?.reasoning_content ??
            parsed.choices?.[0]?.message?.reasoning_content ??
            '';
          const delta = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.message?.content ?? '';
          if (reasoningDelta) {
            reasoningAcc += reasoningDelta;
          }
          if (delta) {
            accumulated += delta;
          }
          if (reasoningDelta || delta) {
            onChunk(accumulated, reasoningAcc || undefined);
          }
        } catch {
          // Ignore partial SSE JSON lines.
        }
      }
    }

    return { text: accumulated, reasoning: reasoningAcc || undefined, provider: 'local-openai' };
  };

  if (config.mode === 'chrome-builtin') return await tryChrome();
  if (config.mode === 'local-openai') return await tryLocalOpenAI();

  if (await isChromeBuiltInAIAvailable()) {
    try {
      return await tryChrome();
    } catch {
      // Fall through to local OpenAI-compatible endpoint.
    }
  }
  return await tryLocalOpenAI();
}

export interface ToolPlanDecision {
  tool: string;
  args: Record<string, unknown>;
}

/** Parse a JSON tool-selection object from an LLM response, tolerating markdown code fences. */
export function parseToolPlan(raw: string): ToolPlanDecision | null {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
  const match = /\{[\s\S]*\}/.exec(cleaned);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]) as { tool?: unknown; args?: unknown };
    if (typeof parsed.tool === 'string' && parsed.tool.length > 0) {
      const args =
        typeof parsed.args === 'object' && parsed.args !== null && !Array.isArray(parsed.args)
          ? (parsed.args as Record<string, unknown>)
          : {};
      return { tool: parsed.tool, args };
    }
  } catch {
    return null;
  }
  return null;
}

export function buildToolSelectionPrompt(tools: RecipeTool[], historySummary?: string): string {
  const catalog = tools.map((t) => ({
    name: t.name,
    description: t.description,
    parameters: t.inputSchema.properties,
    required: t.inputSchema.required ?? [],
  }));

  const parts = [
    'You are WebMCP Pilot, an on-device browser agent.',
    'Decide whether to call one of the available page WebMCP tools to answer the user.',
    'If a tool is needed, respond ONLY with JSON: {"tool": "<name>", "args": {...}}.',
    'If no tool is needed or the task is already answered by previous tool results, respond ONLY with JSON: {"tool": "none", "args": {}}.',
    `Available tools:\n${JSON.stringify(catalog, null, 2)}`,
  ];
  if (historySummary) {
    parts.push(`Recent context:\n${historySummary}`);
  }
  return parts.join('\n\n');
}
