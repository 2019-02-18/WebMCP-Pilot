import { findMatchingRecipes } from '@/lib/host-matcher';
import type { LocalePreference } from '@/lib/i18n';
import type { LocalAIConfig } from '@/lib/local-ai';
import { validateRecipe } from '@/lib/schema-validator';
import {
  appendAuditLog,
  loadBridgeState,
  saveCachedRegistry,
  saveChatSessions,
  saveDisabledRecipeIds,
  saveMonitors,
  saveRecipes,
  saveSettings,
  saveSources,
} from '@/lib/storage';
import type {
  AuditLogEntry,
  ChatSession,
  MonitorTask,
  RecipeRegistry,
  RegistrySource,
  ThemePreference,
  WebMCPRecipe,
} from '@/lib/types';

async function updateTabBadge(tabId: number | undefined, url: string | undefined): Promise<void> {
  if (!tabId || !url) return;
  const state = await loadBridgeState();
  const matched = findMatchingRecipes(state.recipes, url, new Set(state.disabledRecipeIds));
  const toolCount = matched.reduce((sum, r) => sum + r.tools.length, 0);

  await chrome.action.setBadgeText({
    tabId,
    text: toolCount > 0 ? String(toolCount) : '',
  });
  if (toolCount > 0) {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#0f766e' });
  }
}

async function broadcastRefreshToTabs(): Promise<void> {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (tab.id) {
      void updateTabBadge(tab.id, tab.url);
      chrome.tabs.sendMessage(tab.id, { type: 'REFRESH_RECIPES' }).catch(() => {});
    }
  }
}

function toJsDelivrUrl(rawUrl: string): string | null {
  const match = /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/.exec(rawUrl);
  if (!match) return null;
  return `https://cdn.jsdelivr.net/gh/${match[1]}/${match[2]}@${match[3]}/${match[4]}`;
}

async function syncRegistryFromSources(): Promise<{ registry: RecipeRegistry | null; error?: string }> {
  const state = await loadBridgeState();
  const enabledSources = state.sources.filter((s) => s.enabled);
  if (enabledSources.length === 0) {
    return { registry: state.cachedRegistry, error: 'No enabled registry sources' };
  }

  for (const source of enabledSources) {
    const candidates = [source.registryUrl];
    if (source.registryUrl.includes('/main/')) {
      candidates.push(source.registryUrl.replace('/main/', '/master/'));
    }
    const cdn = toJsDelivrUrl(source.registryUrl);
    if (cdn) candidates.push(cdn);

    let lastErr = '';
    for (const url of candidates) {
      try {
        const res = await fetch(url, { cache: 'no-cache' });
        if (!res.ok) {
          lastErr = `HTTP ${res.status}`;
          continue;
        }
        const registry = (await res.json()) as RecipeRegistry;
        await saveCachedRegistry(registry);
        return { registry };
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err);
      }
    }
    return { registry: state.cachedRegistry, error: `${source.name}: ${lastErr}` };
  }
  return { registry: state.cachedRegistry };
}

function hashText(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

export function computeJitteredDelayMinutes(baseMinutes: number, jitterPercent: number): number {
  const safeBase = Math.max(1, baseMinutes);
  const clampedPct = Math.max(0, Math.min(80, jitterPercent));
  if (clampedPct === 0) return safeBase;
  const spread = safeBase * (clampedPct / 100);
  const offset = (Math.random() * 2 - 1) * spread;
  return Math.max(1, Number((safeBase + offset).toFixed(2)));
}

async function scheduleSingleMonitorAlarm(task: MonitorTask): Promise<number | undefined> {
  const alarmName = `monitor:${task.id}`;
  await chrome.alarms.clear(alarmName);
  if (!task.enabled) return undefined;
  const delayMinutes = computeJitteredDelayMinutes(task.intervalMinutes, task.jitterPercent ?? 20);
  const nextRunAt = Date.now() + Math.round(delayMinutes * 60_000);
  chrome.alarms.create(alarmName, { delayInMinutes: delayMinutes });
  return nextRunAt;
}

async function syncMonitorAlarms(monitors: MonitorTask[]): Promise<void> {
  await chrome.alarms.clearAll();
  let updated = false;
  for (let i = 0; i < monitors.length; i++) {
    const m = monitors[i];
    if (m.enabled) {
      const nextRunAt = await scheduleSingleMonitorAlarm(m);
      monitors[i] = { ...m, nextRunAt };
      updated = true;
    } else if (m.nextRunAt !== undefined) {
      monitors[i] = { ...m, nextRunAt: undefined };
      updated = true;
    }
  }
  if (updated) {
    await saveMonitors(monitors);
  }
}

async function waitForTabLoad(tabId: number, timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) return;
    if (tab.status === 'complete') return;
    await new Promise((r) => setTimeout(r, 300));
  }
}

async function runMonitorTask(monitorId: string): Promise<{ ok: boolean; changed?: boolean; error?: string }> {
  const state = await loadBridgeState();
  const idx = state.monitors.findIndex((m) => m.id === monitorId);
  if (idx === -1) return { ok: false, error: 'Monitor not found' };
  const task = state.monitors[idx];

  let targetTabId: number | undefined;
  let createdTempTab = false;

  try {
    const existingTabs = await chrome.tabs.query({});
    const matchedTab = existingTabs.find((t) => t.id && t.url && t.url.startsWith(task.url));
    if (matchedTab?.id) {
      targetTabId = matchedTab.id;
    } else {
      const created = await chrome.tabs.create({ url: task.url, active: false });
      targetTabId = created.id;
      createdTempTab = true;
      if (targetTabId) await waitForTabLoad(targetTabId);
    }

    if (!targetTabId) throw new Error('Unable to open target tab');

    await chrome.scripting.executeScript({ target: { tabId: targetTabId }, files: ['content-scripts/injected.js'], world: 'MAIN' });
    await chrome.scripting.executeScript({ target: { tabId: targetTabId }, files: ['content-scripts/content.js'] });
    // Randomized human-like settle delay (350ms - 1100ms) to reduce bot-detection risk
    const randomDelayMs = 350 + Math.floor(Math.random() * 750);
    await new Promise((r) => setTimeout(r, randomDelayMs));

    const res = (await chrome.tabs.sendMessage(targetTabId, {
      type: 'EXECUTE_TOOL',
      toolName: task.toolName,
      args: {},
      approved: false,
    })) as { ok: boolean; result?: unknown; error?: string };

    if (!res.ok) throw new Error(res.error ?? 'Tool execution failed');

    const serialized = JSON.stringify(res.result ?? null);
    const nextHash = hashText(serialized);
    const changed = Boolean(task.lastHash && task.lastHash !== nextHash);
    const keyword = task.keywordFilter?.trim().toLowerCase() ?? '';
    const keywordMatched = !keyword || serialized.toLowerCase().includes(keyword);
    const shouldNotify = changed && keywordMatched;
    const preview = serialized.slice(0, 140);

    const nextRunAt = await scheduleSingleMonitorAlarm(task);
    state.monitors[idx] = {
      ...task,
      lastRunAt: Date.now(),
      nextRunAt,
      lastHash: nextHash,
      lastSummary: preview,
      lastError: undefined,
      changeCount: (task.changeCount ?? 0) + (shouldNotify ? 1 : 0),
    };
    await saveMonitors(state.monitors);

    if (shouldNotify) {
      chrome.notifications.create(`webmcp-monitor-${task.id}-${Date.now()}`, {
        type: 'basic',
        iconUrl: 'icons/icon-128.png',
        title: `WebMCP Pilot · ${task.name}`,
        message: `Updated: ${preview}`,
      });
    }
    return { ok: true, changed: shouldNotify };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const nextRunAt = await scheduleSingleMonitorAlarm(task);
    state.monitors[idx] = { ...task, lastRunAt: Date.now(), nextRunAt, lastError: msg };
    await saveMonitors(state.monitors);
    return { ok: false, error: msg };
  } finally {
    if (createdTempTab && targetTabId) {
      chrome.tabs.remove(targetTabId).catch(() => {});
    }
  }
}

export default defineBackground(() => {
  chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});
  void loadBridgeState().then((s) => syncMonitorAlarms(s.monitors));

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name.startsWith('monitor:')) {
      const id = alarm.name.slice('monitor:'.length);
      void runMonitorTask(id);
    }
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status === 'complete' || changeInfo.url) {
      void updateTabBadge(tabId, tab.url);
    }
  });

  chrome.tabs.onActivated.addListener(async ({ tabId }) => {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (tab) {
      void updateTabBadge(tabId, tab.url);
    }
  });

  chrome.runtime.onMessage.addListener((message: Record<string, unknown>, sender, sendResponse) => {
    const type = message.type;

    if (type === 'ENSURE_TAB_INJECTED') {
      const tabId = Number(message.tabId ?? 0);
      if (!tabId) {
        sendResponse({ ok: false });
        return false;
      }
      void (async () => {
        try {
          await chrome.scripting.executeScript({
            target: { tabId },
            files: ['content-scripts/injected.js'],
            world: 'MAIN',
          });
          await chrome.scripting.executeScript({
            target: { tabId },
            files: ['content-scripts/content.js'],
          });
          sendResponse({ ok: true });
        } catch (err) {
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
        }
      })();
      return true;
    }

    if (type === 'GET_MATCHING_RECIPES') {
      const url = typeof message.url === 'string' ? message.url : '';
      void loadBridgeState().then((state) => {
        const matched = findMatchingRecipes(state.recipes, url, new Set(state.disabledRecipeIds));
        void updateTabBadge(sender.tab?.id, url);
        sendResponse({ recipes: matched });
      });
      return true;
    }

    if (type === 'GET_STATE') {
      void loadBridgeState().then((state) => sendResponse({ state }));
      return true;
    }

    if (type === 'TOGGLE_RECIPE') {
      const recipeId = String(message.recipeId ?? '');
      const enabled = Boolean(message.enabled);
      void loadBridgeState().then(async (state) => {
        const set = new Set(state.disabledRecipeIds);
        if (enabled) set.delete(recipeId);
        else set.add(recipeId);
        await saveDisabledRecipeIds(Array.from(set));
        await broadcastRefreshToTabs();
        sendResponse({ ok: true });
      });
      return true;
    }

    if (type === 'DELETE_RECIPE') {
      const recipeId = String(message.recipeId ?? '');
      void loadBridgeState().then(async (state) => {
        const remaining = state.recipes.filter((r) => r.id !== recipeId);
        await saveRecipes(remaining);
        await broadcastRefreshToTabs();
        sendResponse({ ok: true });
      });
      return true;
    }

    if (type === 'IMPORT_RECIPE_JSON') {
      const rawJson = String(message.rawJson ?? '');
      void (async () => {
        try {
          const parsed: unknown = JSON.parse(rawJson);
          const check = validateRecipe(parsed);
          if (!check.valid || !check.recipe) {
            sendResponse({ ok: false, errors: check.errors });
            return;
          }
          const state = await loadBridgeState();
          const map = new Map<string, WebMCPRecipe>(state.recipes.map((r) => [r.id, r]));
          map.set(check.recipe.id, check.recipe);
          await saveRecipes(Array.from(map.values()));
          await broadcastRefreshToTabs();
          sendResponse({ ok: true, recipe: check.recipe });
        } catch (err) {
          sendResponse({ ok: false, errors: [err instanceof Error ? err.message : 'Invalid JSON'] });
        }
      })();
      return true;
    }

    if (type === 'INSTALL_RECIPE_FROM_URL') {
      const url = String(message.url ?? '');
      void (async () => {
        try {
          const res = await fetch(url, { cache: 'no-cache' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const parsed: unknown = await res.json();
          const check = validateRecipe(parsed);
          if (!check.valid || !check.recipe) {
            sendResponse({ ok: false, errors: check.errors });
            return;
          }
          const state = await loadBridgeState();
          const map = new Map<string, WebMCPRecipe>(state.recipes.map((r) => [r.id, r]));
          map.set(check.recipe.id, check.recipe);
          await saveRecipes(Array.from(map.values()));
          await broadcastRefreshToTabs();
          sendResponse({ ok: true, recipe: check.recipe });
        } catch (err) {
          sendResponse({ ok: false, errors: [err instanceof Error ? err.message : 'Fetch failed'] });
        }
      })();
      return true;
    }

    if (type === 'SYNC_REGISTRY') {
      void syncRegistryFromSources().then((result) => sendResponse(result));
      return true;
    }

    if (type === 'ADD_SOURCE') {
      const name = String(message.name ?? '').trim();
      const registryUrl = String(message.registryUrl ?? '').trim();
      void loadBridgeState().then(async (state) => {
        const next: RegistrySource[] = [
          ...state.sources,
          { id: `custom-${Date.now()}`, name: name || 'Custom Registry', registryUrl, enabled: true },
        ];
        await saveSources(next);
        sendResponse({ ok: true, sources: next });
      });
      return true;
    }

    if (type === 'SAVE_SETTINGS') {
      const locale = (message.locale as LocalePreference) ?? 'auto';
      const theme = (message.theme as ThemePreference) ?? 'system';
      const aiConfig = message.aiConfig as LocalAIConfig;
      void saveSettings(locale, theme, aiConfig).then(() => sendResponse({ ok: true }));
      return true;
    }

    if (type === 'SAVE_CHAT_SESSIONS') {
      const sessions = (message.sessions as ChatSession[]) ?? [];
      const activeSessionId = (message.activeSessionId as string | null) ?? null;
      void saveChatSessions(sessions, activeSessionId).then(() => sendResponse({ ok: true }));
      return true;
    }

    if (type === 'SAVE_MONITORS') {
      const monitors = (message.monitors as MonitorTask[]) ?? [];
      void saveMonitors(monitors)
        .then(() => syncMonitorAlarms(monitors))
        .then(() => sendResponse({ ok: true }));
      return true;
    }

    if (type === 'RUN_MONITOR_NOW') {
      const monitorId = String(message.monitorId ?? '');
      void runMonitorTask(monitorId).then((res) => sendResponse(res));
      return true;
    }

    if (type === 'RECORD_AUDIT') {
      const payload = message.payload as Omit<AuditLogEntry, 'id' | 'timestamp'>;
      const entry: AuditLogEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
        ...payload,
      };
      void appendAuditLog(entry).then(() => sendResponse({ ok: true }));
      return true;
    }

    return false;
  });
});
