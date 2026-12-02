import { BUILTIN_RECIPES } from './builtin-recipes';
import type { LocalePreference } from './i18n';
import { DEFAULT_AI_CONFIG, DEFAULT_MODEL_PROFILES, type LocalAIConfig } from './local-ai';
import type {
  AuditLogEntry,
  BridgeStateSnapshot,
  ChatSession,
  MonitorTask,
  RecipeRegistry,
  RegistrySource,
  ThemePreference,
  WebMCPRecipe,
} from './types';

export const DEFAULT_SOURCES: RegistrySource[] = [
  {
    id: 'official-webmcp-recipes',
    name: 'Official WebMCP Recipes',
    registryUrl: 'https://raw.githubusercontent.com/2019-02-18/webmcp-recipes/main/registry.json',
    enabled: true,
  },
];

const STORAGE_KEYS = {
  recipes: 'webmcp_pilot_recipes',
  disabledIds: 'webmcp_pilot_disabled_ids',
  sources: 'webmcp_pilot_sources',
  cachedRegistry: 'webmcp_pilot_cached_registry',
  auditLogs: 'webmcp_pilot_audit_logs',
  locale: 'webmcp_pilot_locale',
  theme: 'webmcp_pilot_theme',
  aiConfig: 'webmcp_pilot_ai_config',
  chatSessions: 'webmcp_pilot_chat_sessions',
  activeSessionId: 'webmcp_pilot_active_session_id',
  monitors: 'webmcp_pilot_monitors',
} as const;

export async function loadBridgeState(): Promise<BridgeStateSnapshot> {
  const stored = await chrome.storage.local.get([
    STORAGE_KEYS.recipes,
    STORAGE_KEYS.disabledIds,
    STORAGE_KEYS.sources,
    STORAGE_KEYS.cachedRegistry,
    STORAGE_KEYS.auditLogs,
    STORAGE_KEYS.locale,
    STORAGE_KEYS.theme,
    STORAGE_KEYS.aiConfig,
    STORAGE_KEYS.chatSessions,
    STORAGE_KEYS.activeSessionId,
    STORAGE_KEYS.monitors,
  ]);

  const customOrSynced = Array.isArray(stored[STORAGE_KEYS.recipes])
    ? (stored[STORAGE_KEYS.recipes] as WebMCPRecipe[])
    : [];

  const mergedMap = new Map<string, WebMCPRecipe>();
  for (const r of BUILTIN_RECIPES) mergedMap.set(r.id, r);
  for (const r of customOrSynced) mergedMap.set(r.id, r);

  const storedSources = stored[STORAGE_KEYS.sources];
  const sources =
    Array.isArray(storedSources) && storedSources.length > 0
      ? (storedSources as RegistrySource[])
      : DEFAULT_SOURCES;

  const rawAi = stored[STORAGE_KEYS.aiConfig];
  const aiConfig: LocalAIConfig =
    typeof rawAi === 'object' && rawAi !== null
      ? {
          ...DEFAULT_AI_CONFIG,
          ...(rawAi as Partial<LocalAIConfig>),
          profiles:
            Array.isArray((rawAi as Partial<LocalAIConfig>).profiles) &&
            ((rawAi as Partial<LocalAIConfig>).profiles?.length ?? 0) > 0
              ? (rawAi as Partial<LocalAIConfig>).profiles
              : DEFAULT_MODEL_PROFILES,
        }
      : DEFAULT_AI_CONFIG;

  const rawLocale = stored[STORAGE_KEYS.locale];
  const locale: LocalePreference =
    rawLocale === 'en' || rawLocale === 'zh-CN' || rawLocale === 'auto' ? rawLocale : 'auto';

  const rawTheme = stored[STORAGE_KEYS.theme];
  const theme: ThemePreference =
    rawTheme === 'light' || rawTheme === 'dark' || rawTheme === 'system' ? rawTheme : 'system';

  const chatSessions = Array.isArray(stored[STORAGE_KEYS.chatSessions])
    ? (stored[STORAGE_KEYS.chatSessions] as ChatSession[])
    : [];
  const activeSessionId =
    typeof stored[STORAGE_KEYS.activeSessionId] === 'string'
      ? (stored[STORAGE_KEYS.activeSessionId] as string)
      : null;

  const monitors = Array.isArray(stored[STORAGE_KEYS.monitors])
    ? (stored[STORAGE_KEYS.monitors] as MonitorTask[])
    : [];

  return {
    recipes: Array.from(mergedMap.values()),
    disabledRecipeIds: Array.isArray(stored[STORAGE_KEYS.disabledIds])
      ? (stored[STORAGE_KEYS.disabledIds] as string[])
      : [],
    sources,
    cachedRegistry: (stored[STORAGE_KEYS.cachedRegistry] as RecipeRegistry | undefined) ?? null,
    auditLogs: Array.isArray(stored[STORAGE_KEYS.auditLogs])
      ? (stored[STORAGE_KEYS.auditLogs] as AuditLogEntry[])
      : [],
    locale,
    theme,
    aiConfig,
    chatSessions,
    activeSessionId,
    monitors,
  };
}

export async function saveMonitors(monitors: MonitorTask[]): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.monitors]: monitors });
}

export async function saveChatSessions(sessions: ChatSession[], activeSessionId: string | null): Promise<void> {
  await chrome.storage.local.set({
    [STORAGE_KEYS.chatSessions]: sessions.slice(0, 30),
    [STORAGE_KEYS.activeSessionId]: activeSessionId,
  });
}

export async function saveSettings(
  locale: LocalePreference,
  theme: ThemePreference,
  aiConfig: LocalAIConfig,
): Promise<void> {
  await chrome.storage.local.set({
    [STORAGE_KEYS.locale]: locale,
    [STORAGE_KEYS.theme]: theme,
    [STORAGE_KEYS.aiConfig]: aiConfig,
  });
}

export async function saveRecipes(recipes: WebMCPRecipe[]): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.recipes]: recipes });
}

export async function saveDisabledRecipeIds(ids: string[]): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.disabledIds]: ids });
}

export async function saveSources(sources: RegistrySource[]): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.sources]: sources });
}

export async function saveCachedRegistry(registry: RecipeRegistry): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.cachedRegistry]: registry });
}

export async function appendAuditLog(entry: AuditLogEntry): Promise<void> {
  const stored = await chrome.storage.local.get(STORAGE_KEYS.auditLogs);
  const existing = Array.isArray(stored[STORAGE_KEYS.auditLogs])
    ? (stored[STORAGE_KEYS.auditLogs] as AuditLogEntry[])
    : [];
  const next = [entry, ...existing].slice(0, 100);
  await chrome.storage.local.set({ [STORAGE_KEYS.auditLogs]: next });
}
