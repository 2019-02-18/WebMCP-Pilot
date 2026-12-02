import { BUILTIN_RECIPES } from '@/lib/builtin-recipes';
import { findMatchingRecipes, matchHost } from '@/lib/host-matcher';
import { resolveLocale, t, type LocalePreference, type SupportedLocale } from '@/lib/i18n';
import { Icons, iconSvg } from '@/lib/icons';
import {
  buildToolSelectionPrompt,
  detectActiveProvider,
  fetchAvailableModels,
  getActiveAIConfig,
  getContextCharBudget,
  isChromeBuiltInAIAvailable,
  parseToolPlan,
  runLocalPrompt,
  streamLocalPrompt,
  type AIMode,
  type ChatTurn,
  type ModelProfile,
} from '@/lib/local-ai';
import { renderMarkdownToHtml } from '@/lib/markdown-render';
import { formatResultAsCsv, formatResultAsMarkdown } from '@/lib/result-formatter';
import { isToolReadOnly } from '@/lib/schema-validator';
import type {
  BridgeStateSnapshot,
  ChatMessage,
  ChatSession,
  ChatToolCallRecord,
  MonitorTask,
  RecipeTool,
  ThemePreference,
  WebMCPRecipe,
} from '@/lib/types';

type ViewMode =
  | 'chat'
  | 'history'
  | 'current-page'
  | 'settings'
  | 'settings-ai'
  | 'settings-ai-edit'
  | 'settings-webmcp'
  | 'settings-monitors'
  | 'settings-import';

let viewMode: ViewMode = 'chat';
let locale: SupportedLocale = 'en';
let activeUrl = '';
let activeTabId: number | undefined;
let includePageContext = true;
let activeAbort: AbortController | null = null;
let cachedState: BridgeStateSnapshot | null = null;
let attachedTools: string[] = [];
let editingProfileId: string | null = null;
let draftEditProfile: ModelProfile | null = null;
let fetchedModelPool: string[] = [];
let marketSearchQuery = '';
let visibleMessageCount = 20;
let editingMonitorId: string | null = null;

const mainViewEl = document.getElementById('mainView') as HTMLElement;
const brandMarkEl = document.getElementById('brandMark') as HTMLElement;
const sitePillBtn = document.getElementById('sitePillBtn') as HTMLButtonElement;
const newChatBtn = document.getElementById('newChatBtn') as HTMLButtonElement;
const historyBtn = document.getElementById('historyBtn') as HTMLButtonElement;
const settingsBtn = document.getElementById('settingsBtn') as HTMLButtonElement;

const BRAND_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><line x1="3" y1="9" x2="21" y2="9"/><circle cx="9" cy="14" r="1.5" fill="currentColor"/><circle cx="15" cy="16" r="1.5" fill="#38bdf8" stroke="#38bdf8"/><line x1="10.4" y1="14.5" x2="13.6" y2="15.5"/></svg>`;
brandMarkEl.innerHTML = BRAND_SVG;
newChatBtn.innerHTML = iconSvg(Icons.Plus, { size: 15 });
historyBtn.innerHTML = iconSvg(Icons.History, { size: 15 });
settingsBtn.innerHTML = iconSvg(Icons.Settings, { size: 15 });

function applyTheme(theme: ThemePreference): void {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const effective = theme === 'system' ? (prefersDark ? 'dark' : 'light') : theme;
  document.documentElement.setAttribute('data-theme', effective);
}

function escapeHtml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function fetchState(): Promise<BridgeStateSnapshot> {
  const res = (await chrome.runtime.sendMessage({ type: 'GET_STATE' })) as { state: BridgeStateSnapshot };
  cachedState = res.state;
  return res.state;
}

async function fetchActiveTab(): Promise<{ id?: number; url: string }> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return { id: tabs[0]?.id, url: tabs[0]?.url ?? '' };
}

async function sendMessageWithAutoInject<T>(tabId: number, payload: Record<string, unknown>): Promise<T> {
  try {
    return (await chrome.tabs.sendMessage(tabId, payload)) as T;
  } catch {
    await chrome.runtime.sendMessage({ type: 'ENSURE_TAB_INJECTED', tabId });
    await new Promise((r) => window.setTimeout(r, 150));
    return (await chrome.tabs.sendMessage(tabId, payload)) as T;
  }
}

async function executePageTool(toolName: string, args: Record<string, unknown>, approved = false): Promise<unknown> {
  if (!activeTabId) throw new Error('No active browser tab');
  const res = await sendMessageWithAutoInject<{ ok: boolean; result?: unknown; error?: string }>(activeTabId, {
    type: 'EXECUTE_TOOL',
    toolName,
    args,
    approved,
  });
  if (!res.ok) throw new Error(res.error ?? 'Execution failed');
  return res.result;
}

async function readCurrentPageContext(): Promise<{ title: string; url: string; text: string } | null> {
  if (!activeTabId) return null;
  try {
    return await sendMessageWithAutoInject<{ title: string; url: string; text: string }>(activeTabId, {
      type: 'GET_PAGE_CONTEXT',
    });
  } catch {
    return null;
  }
}

function getHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return 'web';
  }
}

function ensureActiveSession(state: BridgeStateSnapshot, host: string): ChatSession {
  if (state.activeSessionId) {
    const found = state.chatSessions.find((s) => s.id === state.activeSessionId);
    if (found) return found;
  }
  const created: ChatSession = {
    id: `chat-${Date.now()}`,
    title: host,
    host,
    updatedAt: Date.now(),
    messages: [],
  };
  state.chatSessions.unshift(created);
  state.activeSessionId = created.id;
  return created;
}

async function persistSessions(state: BridgeStateSnapshot): Promise<void> {
  await chrome.runtime.sendMessage({
    type: 'SAVE_CHAT_SESSIONS',
    sessions: state.chatSessions,
    activeSessionId: state.activeSessionId,
  });
}

function renderVisualDataHtml(result: unknown): string {
  if (result === null || result === undefined) return '<span class="muted">No data</span>';
  if (typeof result === 'string' || typeof result === 'number' || typeof result === 'boolean') {
    return `<div style="white-space:pre-wrap;font-size:12px;">${escapeHtml(String(result))}</div>`;
  }
  if (Array.isArray(result) && result.length > 0 && result.every(isRecord)) {
    const headers = Array.from(new Set(result.flatMap((r) => Object.keys(r))));
    const head = headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
    const rows = result
      .slice(0, 30)
      .map((row) => {
        const cells = headers
          .map((h) => {
            const v = row[h];
            const text = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
            if (text.startsWith('http://') || text.startsWith('https://')) {
              return `<td><a href="${escapeHtml(text)}" target="_blank" rel="noreferrer">${escapeHtml(text.slice(0, 42))}</a></td>`;
            }
            return `<td>${escapeHtml(text)}</td>`;
          })
          .join('');
        return `<tr>${cells}</tr>`;
      })
      .join('');
    return `<table class="data-table"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
  }
  if (isRecord(result)) {
    return Object.entries(result)
      .map(([k, v]) => {
        const valHtml =
          Array.isArray(v) || isRecord(v)
            ? renderVisualDataHtml(v)
            : `<span>${escapeHtml(v === null || v === undefined ? '-' : String(v))}</span>`;
        return `<div style="padding:3px 0;"><strong>${escapeHtml(k)}:</strong> ${valHtml}</div>`;
      })
      .join('');
  }
  return `<pre class="result-pre">${escapeHtml(JSON.stringify(result, null, 2))}</pre>`;
}

function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function renderToolCardHtml(msgId: string, tc: ChatToolCallRecord, idx: number): string {
  const statusIcon =
    tc.status === 'running'
      ? iconSvg(Icons.Loader2, { size: 12, className: 'spin' })
      : tc.status === 'error'
        ? iconSvg(Icons.AlertCircle, { size: 12 })
        : iconSvg(Icons.CheckCircle2, { size: 12 });

  return `
    <div class="mcp-card">
      <div class="mcp-card-head">
        <span class="mcp-head-left">${iconSvg(Icons.Terminal, { size: 13 })} ${escapeHtml(tc.toolTitle)}</span>
        <span class="mcp-badge ${tc.status === 'error' ? 'err' : tc.status === 'running' ? 'running' : ''}">
          ${statusIcon}
          ${escapeHtml(
            tc.status === 'running'
              ? t(locale, 'toolRunning')
              : tc.status === 'error'
                ? t(locale, 'toolError')
                : `${tc.durationMs ?? 0}ms`,
          )}
        </span>
      </div>
      ${tc.error ? `<div class="muted" style="color:var(--danger);margin-top:4px;">${escapeHtml(tc.error)}</div>` : ''}
      ${
        tc.result !== undefined
          ? `<div class="mcp-preview">${renderVisualDataHtml(tc.result)}</div>
             <div class="msg-actions">
               <button class="mini-btn" data-tool-md="${escapeHtml(msgId)}" data-tool-idx="${idx}">${iconSvg(Icons.Copy, { size: 11 })} ${escapeHtml(t(locale, 'copyMarkdown'))}</button>
               <button class="mini-btn" data-tool-csv="${escapeHtml(msgId)}" data-tool-idx="${idx}">${iconSvg(Icons.Download, { size: 11 })} ${escapeHtml(t(locale, 'exportCsv'))}</button>
             </div>
             <details><summary style="cursor:pointer;font-size:11px;color:var(--text-muted);margin-top:4px;">${escapeHtml(t(locale, 'rawJson'))}</summary><pre class="result-pre">${escapeHtml(JSON.stringify(tc.result, null, 2))}</pre></details>`
          : ''
      }
    </div>
  `;
}

function renderThinkingTimelineHtml(reasoning: string): string {
  return reasoning
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<div class="think-step">${escapeHtml(line)}</div>`)
    .join('');
}

function renderMessageHtml(msg: ChatMessage, isLastAssistant: boolean): string {
  if (msg.role === 'user') {
    const refs = msg.referencedTools ?? (msg.referencedTool ? [msg.referencedTool] : []);
    const tagsHtml = refs
      .map((name) => `<span class="ref-pill">${iconSvg(Icons.Wrench, { size: 11 })} ${escapeHtml(name)}</span>`)
      .join('');
    return `
      <div class="msg-row user">
        <div class="msg-bubble">${tagsHtml}${escapeHtml(msg.content)}</div>
      </div>
    `;
  }

  const calls = msg.toolCalls ?? (msg.toolCall ? [msg.toolCall] : []);
  const toolCardsHtml = calls.map((tc, idx) => renderToolCardHtml(msg.id, tc, idx)).join('');
  const isThinkingActive = !msg.content || msg.content === t(locale, 'thinking');
  const thinkTitle =
    !isThinkingActive && msg.reasoningDurationMs
      ? t(locale, 'thoughtDoneLabel', { sec: (msg.reasoningDurationMs / 1000).toFixed(1) })
      : t(locale, 'thinkingLabel');

  const thinkHtml = `<details class="think-box" ${isThinkingActive ? 'open' : ''} style="display:${msg.reasoning ? 'block' : 'none'};">
       <summary>
         <span class="think-summary-left">
           ${isThinkingActive ? '<span class="think-pulse"></span>' : iconSvg(Icons.CheckCircle2, { size: 12 })}
           <span>${escapeHtml(thinkTitle)}</span>
         </span>
         ${iconSvg(Icons.ChevronDown, { size: 12 })}
       </summary>
       <div class="think-body"><div class="think-timeline">${msg.reasoning ? renderThinkingTimelineHtml(msg.reasoning) : ''}</div></div>
     </details>`;
  const bodyHtml = msg.content ? renderMarkdownToHtml(msg.content) : '';
  const actionsHtml = msg.content
    ? `<div class="msg-actions">
         <button class="mini-btn" data-copy-msg="${escapeHtml(msg.id)}">${iconSvg(Icons.Copy, { size: 11 })} ${escapeHtml(t(locale, 'copyText'))}</button>
         ${isLastAssistant ? `<button class="mini-btn" data-regen-msg="${escapeHtml(msg.id)}">${iconSvg(Icons.RotateCcw, { size: 11 })} ${escapeHtml(t(locale, 'regenerate'))}</button>` : ''}
       </div>`
    : '';

  return `
    <div class="msg-row assistant">
      <div class="assistant-header">
        ${BRAND_SVG}
        <span>WebMCP Pilot</span>
      </div>
      <div class="msg-bubble">
        ${thinkHtml}
        ${toolCardsHtml}
        <div class="md-stream-body">${bodyHtml}</div>
        ${actionsHtml}
      </div>
    </div>
  `;
}

function buildConversationTurns(session: ChatSession): ChatTurn[] {
  return session.messages
    .slice(0, -1)
    .filter((m) => m.content && m.content !== t(locale, 'thinking'))
    .slice(-8)
    .map((m) => ({
      role: m.role,
      content: m.content.slice(0, 1200),
    }));
}

function requestToolApprovalInChat(tool: RecipeTool, args: Record<string, unknown>): Promise<boolean> {
  const streamEl = document.getElementById('chatStream');
  if (!streamEl) return Promise.resolve(false);

  return new Promise((resolve) => {
    const card = document.createElement('div');
    card.className = 'mcp-card';
    card.style.borderColor = 'var(--warn)';
    card.innerHTML = `
      <div class="mcp-card-head">
        <span class="mcp-head-left">${iconSvg(Icons.AlertCircle, { size: 13 })} ${escapeHtml(t(locale, 'approvalRequiredTitle'))}</span>
        <span class="mcp-badge running">${escapeHtml(tool.title ?? tool.name)}</span>
      </div>
      <div class="muted" style="font-size:11px;margin-top:4px;">${escapeHtml(tool.description)}</div>
      ${Object.keys(args).length > 0 ? `<pre class="result-pre">${escapeHtml(JSON.stringify(args, null, 2))}</pre>` : ''}
      <div class="msg-actions" style="margin-top:8px;">
        <button class="btn" data-approve="true">${escapeHtml(t(locale, 'allowActionBtn'))}</button>
        <button class="btn secondary" data-approve="false">${escapeHtml(t(locale, 'denyActionBtn'))}</button>
      </div>
    `;
    streamEl.appendChild(card);
    streamEl.scrollTop = streamEl.scrollHeight;

    card.querySelector('[data-approve="true"]')?.addEventListener('click', () => {
      card.remove();
      resolve(true);
    });
    card.querySelector('[data-approve="false"]')?.addEventListener('click', () => {
      card.remove();
      resolve(false);
    });
  });
}

function renderWindowedMessages(session: ChatSession): string {
  const total = session.messages.length;
  const startIdx = Math.max(0, total - visibleMessageCount);
  const hiddenCount = startIdx;
  const sliced = session.messages.slice(startIdx);
  const lastAssistantIdx = sliced.map((m) => m.role).lastIndexOf('assistant');
  const loadMoreHtml =
    hiddenCount > 0
      ? `<div style="text-align:center;"><button id="loadEarlierBtn" class="mini-btn">${escapeHtml(t(locale, 'loadEarlierMessages', { count: hiddenCount }))}</button></div>`
      : '';
  return `${loadMoreHtml}${sliced.map((m, idx) => renderMessageHtml(m, idx === lastAssistantIdx)).join('')}`;
}

function updateStreamOnly(state: BridgeStateSnapshot, session: ChatSession, allTools: RecipeTool[]): void {
  const streamEl = document.getElementById('chatStream');
  if (!streamEl) return;

  streamEl.innerHTML = renderWindowedMessages(session);
  streamEl.scrollTop = streamEl.scrollHeight;

  const sendBtn = document.getElementById('sendBtn') as HTMLButtonElement | null;
  if (sendBtn) {
    sendBtn.classList.toggle('stop', Boolean(activeAbort));
    sendBtn.title = activeAbort ? t(locale, 'stop') : t(locale, 'send');
    sendBtn.innerHTML = activeAbort ? iconSvg(Icons.Square, { size: 12 }) : iconSvg(Icons.ArrowUp, { size: 15 });
  }

  bindStreamActionButtons(state, session, allTools);
}

function bindStreamActionButtons(state: BridgeStateSnapshot, session: ChatSession, allTools: RecipeTool[]): void {
  const streamEl = document.getElementById('chatStream');
  if (streamEl) {
    streamEl.onclick = async (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const installBtn = target?.closest<HTMLButtonElement>('.md-code-install');
      if (installBtn) {
        const rawJson = installBtn.closest('.md-code-wrap')?.querySelector('pre code')?.textContent ?? '';
        const res = (await chrome.runtime.sendMessage({ type: 'IMPORT_RECIPE_JSON', rawJson })) as {
          ok: boolean;
          errors?: string[];
        };
        if (res.ok) {
          installBtn.textContent = t(locale, 'installedGeneratedWebmcp');
          installBtn.disabled = true;
          refreshOnTabChange();
        } else {
          installBtn.textContent = res.errors?.[0] ?? 'Invalid JSON';
        }
        return;
      }

      const copyCodeBtn = target?.closest<HTMLButtonElement>('.md-code-copy-btn');
      if (!copyCodeBtn) return;
      const codeText = copyCodeBtn.closest('.md-code-wrap')?.querySelector('pre code')?.textContent ?? '';
      void navigator.clipboard.writeText(codeText);
      copyCodeBtn.textContent = t(locale, 'copied');
      window.setTimeout(() => {
        copyCodeBtn.textContent = 'Copy';
      }, 1200);
    };
  }

  mainViewEl.querySelectorAll<HTMLButtonElement>('[data-copy-msg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const msg = session.messages.find((m) => m.id === btn.dataset.copyMsg);
      if (!msg) return;
      void navigator.clipboard.writeText(msg.content);
      btn.innerHTML = `${iconSvg(Icons.Check, { size: 11 })} ${escapeHtml(t(locale, 'copied'))}`;
      window.setTimeout(() => {
        btn.innerHTML = `${iconSvg(Icons.Copy, { size: 11 })} ${escapeHtml(t(locale, 'copyText'))}`;
      }, 1200);
    });
  });

  mainViewEl.querySelectorAll<HTMLButtonElement>('[data-regen-msg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = session.messages.findIndex((m) => m.id === btn.dataset.regenMsg);
      if (idx <= 0) return;
      const prevUser = session.messages[idx - 1];
      if (!prevUser || prevUser.role !== 'user') return;
      session.messages.splice(idx, 1);
      void runAgentTurn(
        state,
        session,
        allTools,
        prevUser.content,
        prevUser.referencedTools ?? (prevUser.referencedTool ? [prevUser.referencedTool] : []),
        true,
      );
    });
  });

  mainViewEl.querySelectorAll<HTMLButtonElement>('[data-tool-md]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const msg = session.messages.find((m) => m.id === btn.dataset.toolMd);
      const idx = Number(btn.dataset.toolIdx ?? 0);
      const tc = msg?.toolCalls?.[idx] ?? msg?.toolCall;
      if (!tc) return;
      void navigator.clipboard.writeText(formatResultAsMarkdown(tc.result));
      btn.innerHTML = `${iconSvg(Icons.Check, { size: 11 })} ${escapeHtml(t(locale, 'copied'))}`;
      window.setTimeout(() => {
        btn.innerHTML = `${iconSvg(Icons.Copy, { size: 11 })} ${escapeHtml(t(locale, 'copyMarkdown'))}`;
      }, 1200);
    });
  });

  mainViewEl.querySelectorAll<HTMLButtonElement>('[data-tool-csv]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const msg = session.messages.find((m) => m.id === btn.dataset.toolCsv);
      const idx = Number(btn.dataset.toolIdx ?? 0);
      const tc = msg?.toolCalls?.[idx] ?? msg?.toolCall;
      if (!tc) return;
      downloadTextFile(`${tc.toolName}.csv`, formatResultAsCsv(tc.result), 'text/csv;charset=utf-8');
    });
  });
}

async function runAgentTurn(
  state: BridgeStateSnapshot,
  session: ChatSession,
  allTools: RecipeTool[],
  promptText: string,
  explicitToolNames: string[],
  skipUserPush = false,
): Promise<void> {
  if (!skipUserPush) {
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: promptText,
      timestamp: Date.now(),
      referencedTools: explicitToolNames.length > 0 ? [...explicitToolNames] : undefined,
    };
    session.messages.push(userMsg);
    if (session.messages.length === 1) {
      session.title = promptText.slice(0, 32) || explicitToolNames[0] || session.host;
    }
    session.updatedAt = Date.now();
  }

  const assistantMsg: ChatMessage = {
    id: `a-${Date.now() + 1}`,
    role: 'assistant',
    content: '',
    timestamp: Date.now(),
    toolCalls: [],
  };
  session.messages.push(assistantMsg);

  activeAbort = new AbortController();
  const signal = activeAbort.signal;
  updateStreamOnly(state, session, allTools);
  const activeAI = getActiveAIConfig(state.aiConfig);

  try {
    const provider = await detectActiveProvider(activeAI);
    const charBudget = getContextCharBudget(provider);
    const turns = buildConversationTurns(session);
    const executedOutputs: Array<{ tool: string; result: unknown }> = [];

    const runOneTool = async (tool: RecipeTool, args: Record<string, unknown>) => {
      const started = performance.now();
      const reqFields = tool.inputSchema.required ?? [];
      if (reqFields.length === 1 && args[reqFields[0]] === undefined) {
        const cleanedArg = promptText.replace(/[@/][a-z0-9_]+/gi, '').trim();
        if (cleanedArg) args[reqFields[0]] = cleanedArg;
      }

      if (!isToolReadOnly(tool)) {
        const approved = await requestToolApprovalInChat(tool, args);
        if (!approved) {
          assistantMsg.toolCalls = [
            ...(assistantMsg.toolCalls ?? []),
            {
              toolName: tool.name,
              toolTitle: tool.title ?? tool.name,
              args,
              status: 'error',
              durationMs: 0,
              error: t(locale, 'actionDeniedMsg'),
            },
          ];
          updateStreamOnly(state, session, allTools);
          return;
        }
      }

      const record: ChatToolCallRecord = {
        toolName: tool.name,
        toolTitle: tool.title ?? tool.name,
        args,
        status: 'running',
      };
      assistantMsg.toolCalls = [...(assistantMsg.toolCalls ?? []), record];
      updateStreamOnly(state, session, allTools);

      try {
        const result = await executePageTool(tool.name, args, true);
        record.status = 'success';
        record.durationMs = Math.round(performance.now() - started);
        record.result = result;
        executedOutputs.push({ tool: tool.name, result });
      } catch (err) {
        record.status = 'error';
        record.durationMs = Math.round(performance.now() - started);
        record.error = err instanceof Error ? err.message : String(err);
      }
      updateStreamOnly(state, session, allTools);
    };

    for (const name of explicitToolNames) {
      const found = allTools.find((tool) => tool.name === name);
      if (found) await runOneTool(found, {});
    }

    if (explicitToolNames.length === 0 && provider !== 'none' && allTools.length > 0) {
      for (let step = 0; step < 2; step++) {
        const stepNote =
          locale === 'zh-CN'
            ? `[步骤 ${step + 1}] 正在分析当前页可用的 WebMCP 工具...`
            : `[Step ${step + 1}] Analyzing available page WebMCP tools...`;
        assistantMsg.reasoning = assistantMsg.reasoning ? `${assistantMsg.reasoning}\n${stepNote}` : stepNote;
        assistantMsg.content = t(locale, 'thinking');
        updateStreamOnly(state, session, allTools);

        const obsSummary =
          executedOutputs.length > 0
            ? `Previous tool outputs:\n${JSON.stringify(executedOutputs).slice(0, Math.min(charBudget, 3000))}`
            : undefined;

        try {
          const planRes = await streamLocalPrompt(
            activeAI,
            buildToolSelectionPrompt(allTools, obsSummary),
            promptText,
            () => {},
            signal,
            turns,
          );
          const plan = parseToolPlan(planRes.text);
          if (!plan || plan.tool === 'none') {
            const doneNote =
              locale === 'zh-CN' ? '→ 无需继续调用工具，准备生成回答。' : '→ No additional tool needed, composing answer.';
            assistantMsg.reasoning = `${assistantMsg.reasoning}\n${doneNote}`;
            break;
          }
          const matchedTool = allTools.find((tool) => tool.name === plan.tool);
          if (!matchedTool) break;
          const pickNote =
            locale === 'zh-CN' ? `→ 选择工具: ${matchedTool.title ?? matchedTool.name}` : `→ Selected tool: ${matchedTool.title ?? matchedTool.name}`;
          assistantMsg.reasoning = `${assistantMsg.reasoning}\n${pickNote}`;
          assistantMsg.content = '';
          await runOneTool(matchedTool, plan.args);
        } catch {
          break;
        }
      }
    }

    if (provider !== 'none') {
      const contextPieces: string[] = [];
      if (executedOutputs.length > 0) {
        contextPieces.push(`Executed WebMCP tools:\n${JSON.stringify(executedOutputs).slice(0, charBudget)}`);
      }
      if (includePageContext) {
        const pageCtx = await readCurrentPageContext();
        if (pageCtx) {
          const pageBudget = executedOutputs.length > 0 ? Math.floor(charBudget * 0.5) : charBudget;
          contextPieces.push(`Page Title: ${pageCtx.title}\nURL: ${pageCtx.url}\nContent:\n${pageCtx.text.slice(0, pageBudget)}`);
        }
      }

      const wantsRecipe = /(?:生成|创建|编写|修改|制作|generate|create|build|make)\s*.*(?:webmcp|recipe|适配器)/i.test(
        promptText,
      );

      const recipeGuide = wantsRecipe
        ? `\n\nThe user explicitly asked to generate a WebMCP. DO NOT tell them to build a Chrome MV3 extension — WebMCP Pilot IS the runtime! Output a valid JSON code block matching WebMCP Recipe v1.0.0:
{"$schema":"https://raw.githubusercontent.com/2019-02-18/webmcp-recipes/main/spec/recipe.schema.json","specVersion":"1.0.0","id":"<domain>","name":"<Site Name>","version":"1.0.0","description":"...","match":{"hosts":["<hostname>"]},"tools":[{"name":"<snake_case>","title":"<Title>","description":"...","annotations":{"readOnlyHint":true},"inputSchema":{"type":"object","properties":{}},"steps":[{"action":"extractText","selector":"...","saveAs":"result"}],"output":"{{vars.result}}"}]}
Allowed step actions ONLY: pageInfo, extractText, extractAttribute, extractTable, extractList, extractLinks, click, fill, select, waitFor, scroll, pressKey, navigate.`
        : '';

      const systemPrompt =
        locale === 'zh-CN'
          ? `你是 WebMCP Pilot，一个面向普通网页用户的实用 AI 助手。请直接基于网页工具结果与页面内容，用清晰简洁的 Markdown 回答用户问题。不要主动建议用户修改选择器、写 JS 代码或完善 WebMCP 配置，除非用户明确要求生成或修改 WebMCP。${recipeGuide}`
          : `You are WebMCP Pilot, a practical browser AI assistant for end users. Answer the user's question directly in clean Markdown based on tool results and page content. Do NOT suggest editing CSS selectors, writing JS parsers, or modifying WebMCP configs unless the user explicitly asks to generate/edit a WebMCP.${recipeGuide}`;

      const finalPrompt =
        contextPieces.length > 0 ? `${promptText}\n\n---\n${contextPieces.join('\n\n')}` : promptText;

      const agentBaseReasoning = assistantMsg.reasoning ?? '';
      const thinkStartedAt = performance.now();
      let rafId: number | null = null;
      let latestChunk = '';

      const flushStreamDom = () => {
        rafId = null;
        const streamEl = document.getElementById('chatStream');
        const lastMsgRow = streamEl?.querySelector('.msg-row.assistant:last-child');
        const lastBody = lastMsgRow?.querySelector('.md-stream-body');
        const thinkBox = lastMsgRow?.querySelector<HTMLDetailsElement>('.think-box');
        const thinkTimeline = lastMsgRow?.querySelector('.think-timeline');
        if (thinkBox && thinkTimeline && assistantMsg.reasoning) {
          thinkBox.style.display = 'block';
          thinkBox.open = true;
          thinkTimeline.innerHTML = renderThinkingTimelineHtml(assistantMsg.reasoning);
          const thinkBody = thinkBox.querySelector('.think-body');
          if (thinkBody) thinkBody.scrollTop = thinkBody.scrollHeight;
        }
        if (lastBody) {
          lastBody.innerHTML = renderMarkdownToHtml(latestChunk);
          streamEl!.scrollTop = streamEl!.scrollHeight;
        }
      };

      await streamLocalPrompt(
        activeAI,
        systemPrompt,
        finalPrompt,
        (chunkText, reasoningChunk) => {
          latestChunk = chunkText;
          assistantMsg.content = chunkText;
          if (reasoningChunk) {
            assistantMsg.reasoning = agentBaseReasoning
              ? `${agentBaseReasoning}\n${reasoningChunk}`
              : reasoningChunk;
          }
          if (rafId === null) {
            rafId = window.requestAnimationFrame(flushStreamDom);
          }
        },
        signal,
        turns,
      );
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      if (assistantMsg.reasoning) {
        assistantMsg.reasoningDurationMs = Math.round(performance.now() - thinkStartedAt);
      }
    } else if ((assistantMsg.toolCalls?.length ?? 0) === 0) {
      assistantMsg.content = t(locale, 'aiNotConfigured');
    }
  } catch (err) {
    if ((err as { name?: string })?.name !== 'AbortError') {
      assistantMsg.content = `Error: ${err instanceof Error ? err.message : String(err)}`;
    }
  } finally {
    activeAbort = null;
    session.updatedAt = Date.now();
    await persistSessions(state);
    updateStreamOnly(state, session, allTools);
  }
}

async function renderChatView(state: BridgeStateSnapshot, allTools: RecipeTool[]): Promise<void> {
  const host = getHostname(activeUrl);
  const session = ensureActiveSession(state, host);
  const activeAI = getActiveAIConfig(state.aiConfig);
  const activeProfile = (state.aiConfig.profiles ?? []).find((p) => p.id === state.aiConfig.activeProfileId);

  const initialProviderLabel =
    activeAI.mode === 'chrome-builtin'
      ? 'Chrome AI'
      : activeProfile?.model || activeAI.model || 'LLM';

  const messagesHtml =
    session.messages.length === 0
      ? `
        <div class="welcome-box">
          <div class="welcome-head">
            <div class="welcome-icon">${iconSvg(Icons.Globe, { size: 18 })}</div>
            <div class="welcome-title">${escapeHtml(t(locale, 'welcomeTitle'))}</div>
            <div class="welcome-sub">${escapeHtml(t(locale, 'welcomeSubtitle'))}</div>
          </div>
          <div class="starter-grid">
            ${allTools
              .slice(0, 3)
              .map(
                (tool) => `
              <button class="starter-btn" data-starter-tool="${escapeHtml(tool.name)}">
                <span class="starter-left">${iconSvg(Icons.Terminal, { size: 14 })} <span>${escapeHtml(tool.title ?? tool.name)}</span></span>
                ${iconSvg(Icons.ArrowRight, { size: 14 })}
              </button>
            `,
              )
              .join('')}
            <button class="starter-btn" data-starter-prompt="${escapeHtml(t(locale, 'starterSummarizePage'))}">
              <span class="starter-left">${iconSvg(Icons.FileText, { size: 14 })} <span>${escapeHtml(t(locale, 'starterSummarizePage'))}</span></span>
              ${iconSvg(Icons.ArrowRight, { size: 14 })}
            </button>
          </div>
        </div>
      `
      : renderWindowedMessages(session);

  const attachedChipsHtml =
    attachedTools.length > 0
      ? `<div class="attached-tools-row">
           ${attachedTools
             .map((name) => {
               const tool = allTools.find((item) => item.name === name);
               return `<span class="attached-chip">
                         ${iconSvg(Icons.Wrench, { size: 11 })}
                         <span>@${escapeHtml(tool?.title ?? name)}</span>
                         <button type="button" data-remove-attached="${escapeHtml(name)}">${iconSvg(Icons.X, { size: 11 })}</button>
                       </span>`;
             })
             .join('')}
         </div>`
      : '';

  mainViewEl.innerHTML = `
    <div id="chatStream" class="chat-stream">${messagesHtml}</div>
    <div class="composer-wrap">
      <div id="toolPopover" class="popover-menu" style="display:none;"></div>
      <div id="modelPopover" class="popover-menu" style="display:none;"></div>
      <div class="composer-card">
        ${attachedChipsHtml}
        <textarea id="chatInput" class="composer-input" rows="2" placeholder="${escapeHtml(t(locale, 'composerPlaceholder'))}"></textarea>
        <div class="composer-toolbar">
          <div class="toolbar-left">
            <button id="enginePillBtn" class="pill-toggle" title="${escapeHtml(t(locale, 'settingsAiTitle'))}">
              ${iconSvg(Icons.Cpu, { size: 12 })}
              <span id="enginePillLabel">${escapeHtml(initialProviderLabel)}</span>
              ${iconSvg(Icons.ChevronDown, { size: 11 })}
            </button>
            ${
              allTools.length > 0
                ? `<button id="toolsMenuBtn" class="pill-toggle">
                     ${iconSvg(Icons.Wrench, { size: 12 })}
                     <span>${escapeHtml(t(locale, 'pageToolsBtn'))} (${allTools.length})</span>
                   </button>`
                : ''
            }
            <button id="pageCtxBtn" class="pill-toggle ${includePageContext ? 'active' : ''}">
              ${iconSvg(Icons.FileText, { size: 12 })}
              <span>${escapeHtml(t(locale, 'attachPageContext'))}</span>
            </button>
          </div>
          <button id="sendBtn" class="send-circle-btn ${activeAbort ? 'stop' : ''}" title="${escapeHtml(activeAbort ? t(locale, 'stop') : t(locale, 'send'))}">
            ${activeAbort ? iconSvg(Icons.Square, { size: 12 }) : iconSvg(Icons.ArrowUp, { size: 15 })}
          </button>
        </div>
      </div>
    </div>
  `;

  const streamEl = document.getElementById('chatStream');
  if (streamEl) streamEl.scrollTop = streamEl.scrollHeight;

  void detectActiveProvider(activeAI).then((detected) => {
    const labelEl = document.getElementById('enginePillLabel');
    if (!labelEl) return;
    labelEl.textContent =
      detected === 'chrome-builtin'
        ? 'Chrome AI'
        : detected === 'local-openai'
          ? activeProfile?.model || activeAI.model || 'LLM'
          : t(locale, 'aiProviderNone');
  });

  document.getElementById('loadEarlierBtn')?.addEventListener('click', () => {
    visibleMessageCount += 20;
    updateStreamOnly(state, session, allTools);
  });

  const chatInput = document.getElementById('chatInput') as HTMLTextAreaElement;
  const toolPopover = document.getElementById('toolPopover') as HTMLElement;
  const modelPopover = document.getElementById('modelPopover') as HTMLElement;
  const sendBtn = document.getElementById('sendBtn') as HTMLButtonElement;
  const pageCtxBtn = document.getElementById('pageCtxBtn') as HTMLButtonElement;
  const toolsMenuBtn = document.getElementById('toolsMenuBtn') as HTMLButtonElement | null;
  const enginePillBtn = document.getElementById('enginePillBtn') as HTMLButtonElement;

  let popoverSelectedIdx = 0;
  let currentPopoverTools: RecipeTool[] = [];

  const autoResize = () => {
    chatInput.style.height = 'auto';
    chatInput.style.height = `${Math.min(chatInput.scrollHeight, 130)}px`;
  };

  const attachToolToComposer = (tool: RecipeTool, replaceToken = false) => {
    if (!attachedTools.includes(tool.name)) {
      attachedTools.push(tool.name);
    }
    if (replaceToken) {
      const pos = chatInput.selectionStart ?? chatInput.value.length;
      const before = chatInput.value.slice(0, pos).replace(/(?:^|\s)[@/][a-zA-Z0-9_-]*$/, (m) =>
        m.startsWith(' ') || m.startsWith('\n') ? m[0] : '',
      );
      const after = chatInput.value.slice(pos);
      chatInput.value = `${before}${after}`;
    }
    toolPopover.style.display = 'none';
    const savedText = chatInput.value;
    void renderChatView(state, allTools).then(() => {
      const nextInput = document.getElementById('chatInput') as HTMLTextAreaElement | null;
      if (nextInput) {
        nextInput.value = savedText;
        nextInput.focus();
      }
    });
  };

  const renderToolsPopover = (toolsToShow: RecipeTool[], fromTyping = false) => {
    currentPopoverTools = toolsToShow;
    popoverSelectedIdx = 0;
    if (toolsToShow.length === 0) {
      toolPopover.style.display = 'none';
      return;
    }
    modelPopover.style.display = 'none';
    toolPopover.style.display = 'block';
    toolPopover.innerHTML = toolsToShow
      .map(
        (tool, idx) => `
        <div class="popover-item ${idx === 0 ? 'selected' : ''}" data-pick-tool="${escapeHtml(tool.name)}">
          <div class="popover-title">
            <span>${escapeHtml(tool.title ?? tool.name)}</span>
            <span class="muted">@${escapeHtml(tool.name)}</span>
          </div>
          <div class="muted" style="font-size:11px;">${escapeHtml(tool.description)}</div>
        </div>
      `,
      )
      .join('');

    toolPopover.querySelectorAll<HTMLElement>('[data-pick-tool]').forEach((item) => {
      item.addEventListener('click', () => {
        const picked = allTools.find((tool) => tool.name === item.dataset.pickTool);
        if (picked) attachToolToComposer(picked, fromTyping);
      });
    });
  };

  toolsMenuBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (toolPopover.style.display === 'block') {
      toolPopover.style.display = 'none';
    } else {
      renderToolsPopover(allTools, false);
    }
  });

  enginePillBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toolPopover.style.display = 'none';
    if (modelPopover.style.display === 'block') {
      modelPopover.style.display = 'none';
      return;
    }
    const profiles = state.aiConfig.profiles ?? [];
    modelPopover.style.display = 'block';
    const itemsHtml = profiles
      .flatMap((p) => {
        const modelList = p.models && p.models.length > 0 ? p.models : [p.model];
        return modelList.map((m) => {
          const isCurrent = p.id === state.aiConfig.activeProfileId && m === state.aiConfig.model;
          return `
            <div class="popover-item ${isCurrent ? 'selected' : ''}" data-switch-profile="${escapeHtml(p.id)}" data-switch-model="${escapeHtml(m)}">
              <div class="popover-title">
                <span>${escapeHtml(p.name)}</span>
                <span class="muted">${escapeHtml(m)}</span>
              </div>
            </div>
          `;
        });
      })
      .join('');

    modelPopover.innerHTML = `
      ${itemsHtml}
      <div class="popover-item" data-open-ai-settings="true">
        <div class="popover-title"><span>${iconSvg(Icons.Settings, { size: 12 })} ${escapeHtml(t(locale, 'settingsBtn'))}</span></div>
      </div>
    `;

    modelPopover.querySelectorAll<HTMLElement>('[data-switch-profile]').forEach((el) => {
      el.addEventListener('click', async () => {
        const pid = el.dataset.switchProfile ?? '';
        const targetModel = el.dataset.switchModel ?? '';
        const picked = profiles.find((p) => p.id === pid);
        if (!picked) return;
        picked.model = targetModel || picked.model;
        state.aiConfig.activeProfileId = picked.id;
        state.aiConfig.mode = picked.mode;
        state.aiConfig.endpoint = picked.endpoint;
        state.aiConfig.model = picked.model;
        state.aiConfig.apiKey = picked.apiKey;
        await chrome.runtime.sendMessage({
          type: 'SAVE_SETTINGS',
          locale: state.locale,
          theme: state.theme,
          aiConfig: state.aiConfig,
        });
        modelPopover.style.display = 'none';
        await renderChatView(state, allTools);
      });
    });

    modelPopover.querySelector('[data-open-ai-settings]')?.addEventListener('click', () => {
      viewMode = 'settings-ai';
      void render();
    });
  });

  pageCtxBtn.addEventListener('click', () => {
    includePageContext = !includePageContext;
    pageCtxBtn.classList.toggle('active', includePageContext);
  });

  mainViewEl.querySelectorAll<HTMLButtonElement>('[data-remove-attached]').forEach((btn) => {
    btn.addEventListener('click', () => {
      attachedTools = attachedTools.filter((n) => n !== btn.dataset.removeAttached);
      const savedText = chatInput.value;
      void renderChatView(state, allTools).then(() => {
        const nextInput = document.getElementById('chatInput') as HTMLTextAreaElement | null;
        if (nextInput) nextInput.value = savedText;
      });
    });
  });

  const submitPrompt = () => {
    if (activeAbort) {
      activeAbort.abort();
      return;
    }
    const text = chatInput.value.trim();
    if (!text && attachedTools.length === 0) return;

    const toolsToRun = [...attachedTools];
    attachedTools = [];
    chatInput.value = '';
    autoResize();
    toolPopover.style.display = 'none';

    const displayPrompt = text || toolsToRun.map((n) => `@${n}`).join(' ');
    void runAgentTurn(state, session, allTools, displayPrompt, toolsToRun);
  };

  sendBtn.addEventListener('click', submitPrompt);
  chatInput.addEventListener('keydown', (e: KeyboardEvent) => {
    if (toolPopover.style.display === 'block' && currentPopoverTools.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        popoverSelectedIdx = (popoverSelectedIdx + 1) % currentPopoverTools.length;
        toolPopover.querySelectorAll('.popover-item').forEach((el, i) => el.classList.toggle('selected', i === popoverSelectedIdx));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        popoverSelectedIdx = (popoverSelectedIdx - 1 + currentPopoverTools.length) % currentPopoverTools.length;
        toolPopover.querySelectorAll('.popover-item').forEach((el, i) => el.classList.toggle('selected', i === popoverSelectedIdx));
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        attachToolToComposer(currentPopoverTools[popoverSelectedIdx], true);
        return;
      }
      if (e.key === 'Escape') {
        toolPopover.style.display = 'none';
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitPrompt();
    }
  });

  chatInput.addEventListener('input', () => {
    autoResize();
    const pos = chatInput.selectionStart ?? chatInput.value.length;
    const beforeCursor = chatInput.value.slice(0, pos);
    const triggerMatch = /(?:^|\s)([@/])([a-zA-Z0-9_-]*)$/.exec(beforeCursor);
    if (triggerMatch && allTools.length > 0) {
      const q = triggerMatch[2].toLowerCase();
      const filtered = allTools.filter(
        (tool) => tool.name.toLowerCase().includes(q) || (tool.title ?? '').toLowerCase().includes(q),
      );
      renderToolsPopover(filtered, true);
    } else {
      toolPopover.style.display = 'none';
    }
  });

  mainViewEl.querySelectorAll<HTMLButtonElement>('[data-starter-tool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tool = allTools.find((item) => item.name === btn.dataset.starterTool);
      if (tool) attachToolToComposer(tool, false);
    });
  });

  mainViewEl.querySelectorAll<HTMLButtonElement>('[data-starter-prompt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const prompt = btn.dataset.starterPrompt ?? '';
      if (prompt) void runAgentTurn(state, session, allTools, prompt, []);
    });
  });

  bindStreamActionButtons(state, session, allTools);
}

function renderDrawerHeader(title: string, extraHtml = ''): string {
  return `
    <div class="drawer-header">
      <button id="backToChatBtn" class="icon-btn" title="${escapeHtml(t(locale, 'backToChat'))}">
        ${iconSvg(Icons.ArrowLeft, { size: 15 })}
      </button>
      <span class="drawer-title" style="flex:1;">${escapeHtml(title)}</span>
      ${extraHtml}
    </div>
  `;
}

async function render(): Promise<void> {
  const [state, tabInfo] = await Promise.all([fetchState(), fetchActiveTab()]);
  locale = resolveLocale(state.locale);
  applyTheme(state.theme);
  activeUrl = tabInfo.url;
  activeTabId = tabInfo.id;

  const disabledSet = new Set(state.disabledRecipeIds);
  const matchedRecipes: WebMCPRecipe[] = findMatchingRecipes(state.recipes, activeUrl, disabledSet);
  const allTools = matchedRecipes.flatMap((r) => r.tools);

  newChatBtn.title = t(locale, 'newChat');
  historyBtn.title = t(locale, 'history');
  settingsBtn.title = t(locale, 'settingsBtn');
  sitePillBtn.innerHTML = `
    <span class="site-dot ${allTools.length > 0 ? 'active' : ''}"></span>
    <span>${escapeHtml(allTools.length > 0 ? t(locale, 'pageToolsReady', { count: allTools.length }) : t(locale, 'noPageTools'))}</span>
  `;

  if (viewMode === 'chat') {
    await renderChatView(state, allTools);
    return;
  }

  if (viewMode === 'history') {
    const clearBtn =
      state.chatSessions.length > 0
        ? `<button id="clearHistoryBtn" class="mini-btn">${iconSvg(Icons.Trash2, { size: 12 })} ${escapeHtml(t(locale, 'clearHistory'))}</button>`
        : '';

    mainViewEl.innerHTML = `
      ${renderDrawerHeader(t(locale, 'history'), clearBtn)}
      <div class="drawer-scroll">
        ${
          state.chatSessions.length === 0
            ? `<div class="muted" style="text-align:center;margin-top:40px;">${escapeHtml(t(locale, 'noHistory'))}</div>`
            : state.chatSessions
                .map((s) => {
                  const isActive = s.id === state.activeSessionId;
                  const lastMsg = [...s.messages].reverse().find((m) => m.content.trim().length > 0);
                  const preview = lastMsg ? lastMsg.content.replace(/\s+/g, ' ').slice(0, 70) : '';
                  return `
                    <div class="card" style="cursor:pointer;gap:5px;${isActive ? 'border-color:var(--text-secondary);' : ''}" data-open-session="${escapeHtml(s.id)}">
                      <div class="row">
                        <div style="display:flex;align-items:center;gap:6px;min-width:0;flex:1;">
                          <span class="site-dot ${isActive ? 'active' : ''}"></span>
                          <strong style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(s.title)}</strong>
                        </div>
                        <button class="mini-btn" data-delete-session="${escapeHtml(s.id)}" title="${escapeHtml(t(locale, 'deleteBtn'))}">${iconSvg(Icons.Trash2, { size: 12 })}</button>
                      </div>
                      ${preview ? `<div class="muted" style="font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(preview)}</div>` : ''}
                      <div class="row" style="font-size:11px;">
                        <span class="mcp-badge running">${escapeHtml(s.host)}</span>
                        <span class="muted">${s.messages.length} msgs · ${new Date(s.updatedAt).toLocaleString()}</span>
                      </div>
                    </div>
                  `;
                })
                .join('')
        }
      </div>
    `;

    document.getElementById('clearHistoryBtn')?.addEventListener('click', async () => {
      state.chatSessions = [];
      state.activeSessionId = null;
      visibleMessageCount = 20;
      await persistSessions(state);
      await render();
    });

    mainViewEl.querySelectorAll<HTMLButtonElement>('[data-delete-session]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const sid = btn.dataset.deleteSession ?? '';
        state.chatSessions = state.chatSessions.filter((s) => s.id !== sid);
        if (state.activeSessionId === sid) {
          state.activeSessionId = state.chatSessions[0]?.id ?? null;
          visibleMessageCount = 20;
        }
        await persistSessions(state);
        await render();
      });
    });

    mainViewEl.querySelectorAll<HTMLElement>('[data-open-session]').forEach((el) => {
      el.addEventListener('click', async () => {
        state.activeSessionId = el.dataset.openSession ?? null;
        visibleMessageCount = 20;
        await persistSessions(state);
        viewMode = 'chat';
        await render();
      });
    });
  } else if (viewMode === 'current-page') {
    const host = getHostname(activeUrl);
    const installedIds = new Set(state.recipes.map((r) => r.id));
    const marketMatches = (state.cachedRegistry?.recipes ?? []).filter(
      (entry) => !installedIds.has(entry.id) && entry.hosts.some((h) => matchHost(host, h)),
    );

    mainViewEl.innerHTML = `
      ${renderDrawerHeader(`${t(locale, 'sitesBtn')} · ${host}`)}
      <div class="drawer-scroll">
        ${
          allTools.length === 0
            ? `<div class="card"><div class="muted">${escapeHtml(t(locale, 'noCurrentPageWebmcp'))}</div></div>`
            : matchedRecipes
                .map(
                  (r) => `
              <div class="section-group">
                <div class="section-label">${escapeHtml(r.name)} (v${escapeHtml(r.version)})</div>
                ${r.tools
                  .map((tool) => {
                    const ro = isToolReadOnly(tool);
                    const params = Object.keys(tool.inputSchema.properties ?? {});
                    return `
                      <div class="card">
                        <div class="row">
                          <strong style="font-size:13px;">${escapeHtml(tool.title ?? tool.name)}</strong>
                          <span class="mcp-badge ${ro ? '' : 'running'}">${escapeHtml(t(locale, ro ? 'readOnlyBadge' : 'writeBadge'))}</span>
                        </div>
                        <div class="muted" style="font-size:11px;">@${escapeHtml(tool.name)}${params.length ? ` (${escapeHtml(params.join(', '))})` : ''}</div>
                        <div class="muted">${escapeHtml(tool.description)}</div>
                        <div class="row" style="justify-content:flex-end;gap:6px;">
                          ${
                            ro
                              ? `<button class="btn secondary" style="padding:4px 10px;font-size:11px;" data-schedule-tool="${escapeHtml(tool.name)}" data-schedule-title="${escapeHtml(tool.title ?? tool.name)}">
                                   ${iconSvg(Icons.History, { size: 12 })} ${escapeHtml(t(locale, 'addMonitorBtn'))}
                                 </button>`
                              : ''
                          }
                          <button class="btn secondary" style="padding:4px 10px;font-size:11px;" data-use-in-chat="${escapeHtml(tool.name)}">
                            ${iconSvg(Icons.Terminal, { size: 12 })} ${escapeHtml(t(locale, 'useInChatBtn'))}
                          </button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `,
                )
                .join('')
        }

        ${
          marketMatches.length > 0
            ? `<div class="section-group">
                 <div class="section-label">${escapeHtml(t(locale, 'marketAvailableHint'))}</div>
                 ${marketMatches
                   .map(
                     (entry) => `
                   <div class="card">
                     <div class="row">
                       <div>
                         <strong>${escapeHtml(entry.name)}</strong>
                         <div class="muted" style="font-size:11px;">${escapeHtml(entry.hosts.join(', '))} · ${entry.tools.length} tools</div>
                       </div>
                       <button class="btn" data-install-market-path="${escapeHtml(entry.path)}">${escapeHtml(t(locale, 'installBtn'))}</button>
                     </div>
                   </div>
                 `,
                   )
                   .join('')}
               </div>`
            : allTools.length === 0
              ? `<div class="row" style="justify-content:flex-start;">
                   <button id="discoverMarketBtn" class="btn secondary">${iconSvg(Icons.RefreshCw, { size: 12 })} ${escapeHtml(t(locale, 'checkMarketForSite'))}</button>
                   <span id="discoverStatus" class="muted"></span>
                 </div>`
              : ''
        }
      </div>
    `;

    mainViewEl.querySelectorAll<HTMLButtonElement>('[data-schedule-tool]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const toolName = btn.dataset.scheduleTool ?? '';
        const title = btn.dataset.scheduleTitle ?? toolName;
        if (!toolName || !activeUrl) return;
        const newMonitor: MonitorTask = {
          id: `mon-${Date.now()}`,
          name: `${getHostname(activeUrl)} · ${title}`,
          url: activeUrl,
          toolName,
          intervalMinutes: 30,
          jitterPercent: 20,
          enabled: true,
        };
        state.monitors.unshift(newMonitor);
        await chrome.runtime.sendMessage({ type: 'SAVE_MONITORS', monitors: state.monitors });
        viewMode = 'settings-monitors';
        await render();
      });
    });

    mainViewEl.querySelectorAll<HTMLButtonElement>('[data-use-in-chat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const name = btn.dataset.useInChat ?? '';
        if (name && !attachedTools.includes(name)) attachedTools.push(name);
        viewMode = 'chat';
        void render();
      });
    });

    mainViewEl.querySelectorAll<HTMLButtonElement>('[data-install-market-path]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const relPath = btn.dataset.installMarketPath ?? '';
        const base = (state.sources[0]?.registryUrl ?? '').replace(/\/registry\.json$/, '');
        if (!base || !relPath) return;
        await chrome.runtime.sendMessage({ type: 'INSTALL_RECIPE_FROM_URL', url: `${base}/${relPath}` });
        await render();
      });
    });

    document.getElementById('discoverMarketBtn')?.addEventListener('click', async () => {
      const statusEl = document.getElementById('discoverStatus');
      if (statusEl) statusEl.textContent = t(locale, 'syncing');
      const res = (await chrome.runtime.sendMessage({ type: 'SYNC_REGISTRY' })) as { error?: string };
      if (res.error) {
        if (statusEl) statusEl.textContent = res.error;
      } else {
        await render();
      }
    });
  } else if (viewMode === 'settings') {
    const builtinIds = new Set(BUILTIN_RECIPES.map((b) => b.id));
    const customCount = state.recipes.filter((r) => !builtinIds.has(r.id)).length;
    const profiles = state.aiConfig.profiles ?? [];
    const activeProfile = profiles.find((p) => p.id === state.aiConfig.activeProfileId);

    mainViewEl.innerHTML = `
      ${renderDrawerHeader(t(locale, 'settingsBtn'))}
      <div class="drawer-scroll">
        <div class="section-group">
          <div class="section-label">${escapeHtml(t(locale, 'settingsAppearance'))}</div>
          <div class="card">
            <div class="segmented">
              <button class="seg-btn ${state.theme === 'system' ? 'active' : ''}" data-theme-pick="system">${escapeHtml(t(locale, 'themeSystem'))}</button>
              <button class="seg-btn ${state.theme === 'light' ? 'active' : ''}" data-theme-pick="light">${escapeHtml(t(locale, 'themeLight'))}</button>
              <button class="seg-btn ${state.theme === 'dark' ? 'active' : ''}" data-theme-pick="dark">${escapeHtml(t(locale, 'themeDark'))}</button>
            </div>
            <select id="localeSelect">
              <option value="auto" ${state.locale === 'auto' ? 'selected' : ''}>${escapeHtml(t(locale, 'langAuto'))}</option>
              <option value="zh-CN" ${state.locale === 'zh-CN' ? 'selected' : ''}>${escapeHtml(t(locale, 'langZh'))}</option>
              <option value="en" ${state.locale === 'en' ? 'selected' : ''}>${escapeHtml(t(locale, 'langEn'))}</option>
            </select>
          </div>
        </div>

        <div class="section-group">
          <div class="section-label">${escapeHtml(t(locale, 'settingsBtn'))}</div>
          <div class="card" style="padding:4px;">
            <div class="popover-item" id="navAiProviders" style="padding:10px;">
              <div class="popover-title">
                <span style="display:inline-flex;align-items:center;gap:8px;">${iconSvg(Icons.Cpu, { size: 15 })} ${escapeHtml(t(locale, 'modelProfilesTitle'))}</span>
                ${iconSvg(Icons.ChevronRight, { size: 15 })}
              </div>
              <div class="muted" style="font-size:11px;padding-left:23px;">${escapeHtml(activeProfile?.name ?? '-')} · ${escapeHtml(state.aiConfig.model)}</div>
            </div>
            <div class="popover-item" id="navWebmcpManager" style="padding:10px;border-top:1px solid var(--border);border-radius:0;">
              <div class="popover-title">
                <span style="display:inline-flex;align-items:center;gap:8px;">${iconSvg(Icons.Globe, { size: 15 })} ${escapeHtml(t(locale, 'webmcpManageTitle'))}</span>
                ${iconSvg(Icons.ChevronRight, { size: 15 })}
              </div>
              <div class="muted" style="font-size:11px;padding-left:23px;">${escapeHtml(t(locale, 'installedSites', { count: state.recipes.length }))}</div>
            </div>
            <div class="popover-item" id="navMonitors" style="padding:10px;border-top:1px solid var(--border);border-radius:0;">
              <div class="popover-title">
                <span style="display:inline-flex;align-items:center;gap:8px;">${iconSvg(Icons.History, { size: 15 })} ${escapeHtml(t(locale, 'monitorsTitle'))}</span>
                ${iconSvg(Icons.ChevronRight, { size: 15 })}
              </div>
              <div class="muted" style="font-size:11px;padding-left:23px;">${state.monitors.filter((m) => m.enabled).length} active</div>
            </div>
            <div class="popover-item" id="navImportPacks" style="padding:10px;border-top:1px solid var(--border);border-radius:0 0 8px 8px;">
              <div class="popover-title">
                <span style="display:inline-flex;align-items:center;gap:8px;">${iconSvg(Icons.Blocks, { size: 15 })} ${escapeHtml(t(locale, 'importTitle'))}</span>
                ${iconSvg(Icons.ChevronRight, { size: 15 })}
              </div>
              <div class="muted" style="font-size:11px;padding-left:23px;">${escapeHtml(t(locale, 'customPacksTitle'))}: ${customCount}</div>
            </div>
          </div>
        </div>
      </div>
    `;

    mainViewEl.querySelectorAll<HTMLButtonElement>('[data-theme-pick]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextTheme = (btn.dataset.themePick as ThemePreference) ?? 'system';
        applyTheme(nextTheme);
        await chrome.runtime.sendMessage({
          type: 'SAVE_SETTINGS',
          locale: state.locale,
          theme: nextTheme,
          aiConfig: state.aiConfig,
        });
        await render();
      });
    });

    document.getElementById('localeSelect')?.addEventListener('change', async (e) => {
      const nextLocale = (e.target as HTMLSelectElement).value as LocalePreference;
      await chrome.runtime.sendMessage({
        type: 'SAVE_SETTINGS',
        locale: nextLocale,
        theme: state.theme,
        aiConfig: state.aiConfig,
      });
      await render();
    });

    document.getElementById('navAiProviders')?.addEventListener('click', () => {
      viewMode = 'settings-ai';
      void render();
    });

    document.getElementById('navWebmcpManager')?.addEventListener('click', () => {
      viewMode = 'settings-webmcp';
      void render();
    });

    document.getElementById('navMonitors')?.addEventListener('click', () => {
      viewMode = 'settings-monitors';
      void render();
    });

    document.getElementById('navImportPacks')?.addEventListener('click', () => {
      viewMode = 'settings-import';
      void render();
    });
  } else if (viewMode === 'settings-monitors') {
    const allReadOnlyTools = state.recipes.flatMap((r) =>
      r.tools
        .filter((tool) => isToolReadOnly(tool))
        .map((tool) => ({ recipeName: r.name, name: tool.name, title: tool.title ?? tool.name })),
    );
    const editTarget =
      editingMonitorId === 'new'
        ? {
            id: '',
            name: `${getHostname(activeUrl)} Monitor`,
            url: activeUrl || 'https://news.ycombinator.com',
            toolName: allTools[0]?.name ?? allReadOnlyTools[0]?.name ?? '',
            intervalMinutes: 30,
            jitterPercent: 20,
            keywordFilter: '',
            enabled: true,
          }
        : state.monitors.find((m) => m.id === editingMonitorId) ?? null;

    const monitorEditorHtml = editTarget
      ? `
        <div class="card" style="border-color:var(--border-strong);">
          <div class="field-group">
            <label class="field-label">${escapeHtml(t(locale, 'monitorNameLabel'))}</label>
            <input id="monNameInput" type="text" value="${escapeHtml(editTarget.name)}" />
          </div>
          <div class="field-group">
            <label class="field-label">${escapeHtml(t(locale, 'monitorUrlLabel'))}</label>
            <input id="monUrlInput" type="text" value="${escapeHtml(editTarget.url)}" />
          </div>
          <div class="field-group">
            <label class="field-label">${escapeHtml(t(locale, 'monitorToolLabel'))}</label>
            <select id="monToolSelect">
              ${allReadOnlyTools
                .map(
                  (tl) =>
                    `<option value="${escapeHtml(tl.name)}" ${tl.name === editTarget.toolName ? 'selected' : ''}>${escapeHtml(tl.recipeName)} · ${escapeHtml(tl.title)} (@${escapeHtml(tl.name)})</option>`,
                )
                .join('')}
            </select>
          </div>
          <div class="row">
            <div class="field-group" style="flex:1;">
              <label class="field-label">${escapeHtml(t(locale, 'monitorIntervalLabel'))}</label>
              <input id="monIntervalInput" type="text" value="${escapeHtml(String(editTarget.intervalMinutes))}" />
            </div>
            <div class="field-group" style="flex:1;">
              <label class="field-label">${escapeHtml(t(locale, 'monitorJitterLabel'))}</label>
              <select id="monJitterSelect">
                <option value="0" ${editTarget.jitterPercent === 0 ? 'selected' : ''}>0%</option>
                <option value="15" ${editTarget.jitterPercent === 15 ? 'selected' : ''}>±15%</option>
                <option value="20" ${(editTarget.jitterPercent ?? 20) === 20 ? 'selected' : ''}>±20%</option>
                <option value="35" ${editTarget.jitterPercent === 35 ? 'selected' : ''}>±35%</option>
                <option value="50" ${editTarget.jitterPercent === 50 ? 'selected' : ''}>±50%</option>
              </select>
            </div>
          </div>
          <div class="field-group">
            <label class="field-label">${escapeHtml(t(locale, 'monitorKeywordLabel'))}</label>
            <input id="monKeywordInput" type="text" value="${escapeHtml(editTarget.keywordFilter ?? '')}" placeholder="e.g. price drop, v2.0" />
          </div>
          <div class="row" style="justify-content:flex-start;">
            <button id="saveMonitorBtn" class="btn">${escapeHtml(t(locale, 'saveSettings'))}</button>
            <button id="cancelMonitorBtn" class="btn secondary">${iconSvg(Icons.X, { size: 12 })}</button>
          </div>
        </div>
      `
      : '';

    mainViewEl.innerHTML = `
      ${renderDrawerHeader(
        t(locale, 'monitorsTitle'),
        `<button id="openNewMonitorBtn" class="btn" style="padding:4px 10px;font-size:11px;">${iconSvg(Icons.Plus, { size: 12 })} ${escapeHtml(t(locale, 'newMonitorBtn'))}</button>`,
      )}
      <div class="drawer-scroll">
        ${monitorEditorHtml}
        ${
          state.monitors.length === 0 && !monitorEditorHtml
            ? `<div class="card"><div class="muted">${escapeHtml(t(locale, 'noMonitors'))}</div></div>`
            : state.monitors
                .map(
                  (m) => `
              <div class="card">
                <div class="row">
                  <div style="min-width:0;flex:1;">
                    <div style="display:flex;align-items:center;gap:6px;">
                      <span class="site-dot ${m.enabled ? 'active' : ''}"></span>
                      <strong style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(m.name)}</strong>
                    </div>
                    <div class="muted" style="font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(m.url)}</div>
                  </div>
                  <div style="display:flex;gap:4px;">
                    <button class="mini-btn" data-edit-monitor="${escapeHtml(m.id)}">${iconSvg(Icons.Pencil, { size: 12 })}</button>
                    <button class="mini-btn" data-delete-monitor="${escapeHtml(m.id)}">${iconSvg(Icons.Trash2, { size: 12 })}</button>
                  </div>
                </div>
                <div class="row" style="font-size:11px;">
                  <span class="mcp-badge running">${escapeHtml(t(locale, 'everyMinutes', { min: m.intervalMinutes }))} ±${m.jitterPercent ?? 20}%</span>
                  ${m.keywordFilter ? `<span class="mcp-badge">${escapeHtml(m.keywordFilter)}</span>` : ''}
                  <div style="display:flex;gap:6px;margin-left:auto;">
                    <button class="btn secondary" style="padding:4px 9px;font-size:11px;" data-run-monitor="${escapeHtml(m.id)}">${escapeHtml(t(locale, 'runNowBtn'))}</button>
                    <button class="btn ${m.enabled ? 'secondary' : ''}" style="padding:4px 9px;font-size:11px;" data-toggle-monitor="${escapeHtml(m.id)}">${escapeHtml(t(locale, m.enabled ? 'disable' : 'enable'))}</button>
                  </div>
                </div>
                ${m.nextRunAt ? `<div class="muted" style="font-size:11px;">${escapeHtml(t(locale, 'nextRunLabel'))}: ${new Date(m.nextRunAt).toLocaleTimeString()}</div>` : ''}
                ${m.lastRunAt ? `<div class="muted" style="font-size:11px;">Last: ${new Date(m.lastRunAt).toLocaleTimeString()}${m.changeCount ? ` · ${m.changeCount} updates` : ''}${m.lastError ? ` · Error: ${escapeHtml(m.lastError)}` : ''}</div>` : ''}
                ${m.lastSummary ? `<div class="muted" style="font-size:11px;">${escapeHtml(m.lastSummary)}</div>` : ''}
              </div>
            `,
                )
                .join('')
        }
      </div>
    `;

    document.getElementById('openNewMonitorBtn')?.addEventListener('click', () => {
      editingMonitorId = editingMonitorId === 'new' ? null : 'new';
      void render();
    });

    document.getElementById('cancelMonitorBtn')?.addEventListener('click', () => {
      editingMonitorId = null;
      void render();
    });

    mainViewEl.querySelectorAll<HTMLButtonElement>('[data-edit-monitor]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mid = btn.dataset.editMonitor ?? null;
        editingMonitorId = editingMonitorId === mid ? null : mid;
        void render();
      });
    });

    document.getElementById('saveMonitorBtn')?.addEventListener('click', async () => {
      const name = (document.getElementById('monNameInput') as HTMLInputElement).value.trim() || 'Monitor';
      const url = (document.getElementById('monUrlInput') as HTMLInputElement).value.trim();
      const toolName = (document.getElementById('monToolSelect') as HTMLSelectElement).value;
      const intervalMinutes = Math.max(1, Number((document.getElementById('monIntervalInput') as HTMLInputElement).value) || 30);
      const jitterPercent = Number((document.getElementById('monJitterSelect') as HTMLSelectElement).value) || 0;
      const keywordFilter = (document.getElementById('monKeywordInput') as HTMLInputElement).value.trim();
      if (!url || !toolName) return;

      if (editingMonitorId && editingMonitorId !== 'new') {
        state.monitors = state.monitors.map((m) =>
          m.id === editingMonitorId
            ? { ...m, name, url, toolName, intervalMinutes, jitterPercent, keywordFilter: keywordFilter || undefined }
            : m,
        );
      } else {
        state.monitors.unshift({
          id: `mon-${Date.now()}`,
          name,
          url,
          toolName,
          intervalMinutes,
          jitterPercent,
          keywordFilter: keywordFilter || undefined,
          enabled: true,
        });
      }
      editingMonitorId = null;
      await chrome.runtime.sendMessage({ type: 'SAVE_MONITORS', monitors: state.monitors });
      await render();
    });

    mainViewEl.querySelectorAll<HTMLButtonElement>('[data-toggle-monitor]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const m = state.monitors.find((item) => item.id === btn.dataset.toggleMonitor);
        if (!m) return;
        m.enabled = !m.enabled;
        await chrome.runtime.sendMessage({ type: 'SAVE_MONITORS', monitors: state.monitors });
        await render();
      });
    });

    mainViewEl.querySelectorAll<HTMLButtonElement>('[data-delete-monitor]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        state.monitors = state.monitors.filter((item) => item.id !== btn.dataset.deleteMonitor);
        await chrome.runtime.sendMessage({ type: 'SAVE_MONITORS', monitors: state.monitors });
        await render();
      });
    });

    mainViewEl.querySelectorAll<HTMLButtonElement>('[data-run-monitor]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        await chrome.runtime.sendMessage({ type: 'RUN_MONITOR_NOW', monitorId: btn.dataset.runMonitor });
        await render();
      });
    });
  } else if (viewMode === 'settings-webmcp') {
    const builtinIds = new Set(BUILTIN_RECIPES.map((b) => b.id));
    const installedIds = new Set(state.recipes.map((r) => r.id));
    const marketList = state.cachedRegistry?.recipes ?? [];

    mainViewEl.innerHTML = `
      ${renderDrawerHeader(
        t(locale, 'webmcpManageTitle'),
        `<button id="syncRegistryBtn" class="btn secondary" style="padding:4px 9px;font-size:11px;">${iconSvg(Icons.RefreshCw, { size: 12 })} ${escapeHtml(t(locale, 'syncRegistry'))}</button>`,
      )}
      <div class="drawer-scroll">
        <div class="row">
          <span class="muted">${escapeHtml(t(locale, 'installedSites', { count: state.recipes.length }))}</span>
          <span id="syncStatus" class="muted"></span>
        </div>
        ${state.recipes
          .map((r) => {
            const enabled = !disabledSet.has(r.id);
            const isBuiltin = builtinIds.has(r.id);
            const toolsDetailHtml = r.tools
              .map((tool) => {
                const ro = isToolReadOnly(tool);
                const params = Object.keys(tool.inputSchema.properties ?? {});
                return `
                  <div class="site-tool-row">
                    <div class="row">
                      <strong style="font-size:12px;">${escapeHtml(tool.title ?? tool.name)}</strong>
                      <span class="mcp-badge ${ro ? '' : 'running'}">${escapeHtml(t(locale, ro ? 'readOnlyBadge' : 'writeBadge'))}</span>
                    </div>
                    <div class="muted" style="font-size:11px;">@${escapeHtml(tool.name)}${params.length ? ` (${escapeHtml(params.join(', '))})` : ''}</div>
                    <div class="muted" style="font-size:11px;margin-top:2px;">${escapeHtml(tool.description)}</div>
                  </div>
                `;
              })
              .join('');

            return `
              <div class="card">
                <div class="row">
                  <div>
                    <div style="display:flex;align-items:center;gap:6px;">
                      <strong>${escapeHtml(r.name)}</strong>
                      <span class="muted">v${escapeHtml(r.version)}</span>
                      <span class="mcp-badge ${isBuiltin ? 'running' : ''}">${escapeHtml(t(locale, isBuiltin ? 'builtinBadge' : 'customBadge'))}</span>
                    </div>
                    <div class="muted">${escapeHtml(r.match.hosts.join(', '))} · ${r.tools.length} tools</div>
                  </div>
                  <div style="display:flex;gap:4px;">
                    <button class="btn ${enabled ? 'secondary' : ''}" data-toggle-id="${escapeHtml(r.id)}" data-enabled="${enabled}">
                      ${escapeHtml(t(locale, enabled ? 'disable' : 'enable'))}
                    </button>
                    ${!isBuiltin ? `<button class="mini-btn" data-delete-id="${escapeHtml(r.id)}" title="${escapeHtml(t(locale, 'deleteBtn'))}">${iconSvg(Icons.Trash2, { size: 13 })}</button>` : ''}
                  </div>
                </div>
                <div class="muted">${escapeHtml(r.description)}</div>
                <details>
                  <summary style="cursor:pointer;font-size:11px;color:var(--text-secondary);">${escapeHtml(t(locale, 'viewToolsDetails'))} (${r.tools.length})</summary>
                  <div class="site-tools-list">${toolsDetailHtml}</div>
                </details>
              </div>
            `;
          })
          .join('')}

        ${
          marketList.length > 0
            ? (() => {
                const currentHost = getHostname(activeUrl);
                const q = marketSearchQuery.trim().toLowerCase();
                const filteredMarket = marketList
                  .filter(
                    (entry) =>
                      !q ||
                      entry.name.toLowerCase().includes(q) ||
                      entry.description.toLowerCase().includes(q) ||
                      entry.hosts.some((h) => h.toLowerCase().includes(q)),
                  )
                  .sort((a, b) => {
                    const aMatch = a.hosts.some((h) => matchHost(currentHost, h)) ? 1 : 0;
                    const bMatch = b.hosts.some((h) => matchHost(currentHost, h)) ? 1 : 0;
                    return bMatch - aMatch;
                  });

                return `<div class="section-group">
                  <div class="section-label">${escapeHtml(t(locale, 'communityMarketTitle'))}</div>
                  <input id="marketSearchInput" type="text" value="${escapeHtml(marketSearchQuery)}" placeholder="${escapeHtml(t(locale, 'marketSearchPlaceholder'))}" />
                  <div id="marketCardsList" class="stack" style="display:flex;flex-direction:column;gap:8px;">
                    ${filteredMarket
                      .map((entry) => {
                        const isInstalled = installedIds.has(entry.id);
                        const matchesPage = entry.hosts.some((h) => matchHost(currentHost, h));
                        return `
                          <div class="card" style="${matchesPage ? 'border-color:var(--text-secondary);' : ''}">
                            <div class="row">
                              <div>
                                <div style="display:flex;align-items:center;gap:6px;">
                                  <strong>${escapeHtml(entry.name)}</strong>
                                  <span class="muted">v${escapeHtml(entry.version)}</span>
                                  ${matchesPage ? `<span class="mcp-badge">${escapeHtml(t(locale, 'matchesCurrentSite'))}</span>` : ''}
                                </div>
                                <div class="muted" style="font-size:11px;">${escapeHtml(entry.hosts.join(', '))} · ${entry.tools.length} tools</div>
                              </div>
                              <button class="btn ${isInstalled ? 'secondary' : ''}" data-install-market-path="${escapeHtml(entry.path)}" ${isInstalled ? 'disabled' : ''}>
                                ${escapeHtml(t(locale, isInstalled ? 'installedBtn' : 'installBtn'))}
                              </button>
                            </div>
                            <div class="muted">${escapeHtml(entry.description)}</div>
                          </div>
                        `;
                      })
                      .join('')}
                  </div>
                </div>`;
              })()
            : ''
        }
      </div>
    `;

    document.getElementById('marketSearchInput')?.addEventListener('input', (e) => {
      marketSearchQuery = (e.target as HTMLInputElement).value;
      const pos = (e.target as HTMLInputElement).selectionStart ?? marketSearchQuery.length;
      void render().then(() => {
        const nextSearch = document.getElementById('marketSearchInput') as HTMLInputElement | null;
        if (nextSearch) {
          nextSearch.focus();
          nextSearch.setSelectionRange(pos, pos);
        }
      });
    });

    document.getElementById('syncRegistryBtn')?.addEventListener('click', async () => {
      const statusEl = document.getElementById('syncStatus');
      if (statusEl) statusEl.textContent = t(locale, 'syncing');
      const result = (await chrome.runtime.sendMessage({ type: 'SYNC_REGISTRY' })) as {
        registry?: { count: number };
        error?: string;
      };
      if (result.error) {
        if (statusEl) statusEl.textContent = result.error;
      } else {
        await render();
        const nextStatus = document.getElementById('syncStatus');
        if (nextStatus) nextStatus.textContent = t(locale, 'syncedCount', { count: result.registry?.count ?? 0 });
      }
    });

    mainViewEl.querySelectorAll<HTMLButtonElement>('[data-toggle-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const recipeId = btn.dataset.toggleId ?? '';
        const currentlyEnabled = btn.dataset.enabled === 'true';
        await chrome.runtime.sendMessage({ type: 'TOGGLE_RECIPE', recipeId, enabled: !currentlyEnabled });
        await render();
      });
    });

    mainViewEl.querySelectorAll<HTMLButtonElement>('[data-delete-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await chrome.runtime.sendMessage({ type: 'DELETE_RECIPE', recipeId: btn.dataset.deleteId ?? '' });
        await render();
      });
    });

    mainViewEl.querySelectorAll<HTMLButtonElement>('[data-install-market-path]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const relPath = btn.dataset.installMarketPath ?? '';
        const base = (state.sources[0]?.registryUrl ?? '').replace(/\/registry\.json$/, '');
        if (!base || !relPath) return;
        await chrome.runtime.sendMessage({ type: 'INSTALL_RECIPE_FROM_URL', url: `${base}/${relPath}` });
        await render();
      });
    });

    document.getElementById('discoverMarketBtn')?.addEventListener('click', async () => {
      const statusEl = document.getElementById('discoverStatus');
      if (statusEl) statusEl.textContent = t(locale, 'syncing');
      const res = (await chrome.runtime.sendMessage({ type: 'SYNC_REGISTRY' })) as { error?: string };
      if (res.error) {
        if (statusEl) statusEl.textContent = res.error;
      } else {
        await render();
      }
    });
  } else if (viewMode === 'settings-ai') {
    const profiles = state.aiConfig.profiles ?? [];
    mainViewEl.innerHTML = `
      ${renderDrawerHeader(
        t(locale, 'modelProfilesTitle'),
        `<button id="openAddProfileBtn" class="btn" style="padding:4px 10px;font-size:11px;">${iconSvg(Icons.Plus, { size: 12 })} ${escapeHtml(t(locale, 'addProfileBtn'))}</button>`,
      )}
      <div class="drawer-scroll">
        <div class="muted">${escapeHtml(t(locale, 'settingsAiDesc'))}</div>
        ${profiles
          .map((p) => {
            const isActive = p.id === state.aiConfig.activeProfileId;
            const enabledModels = p.models && p.models.length > 0 ? p.models : [p.model];
            const subtitle =
              p.mode === 'chrome-builtin'
                ? 'On-device Gemini Nano'
                : (() => {
                    try {
                      return new URL(p.endpoint).host;
                    } catch {
                      return p.endpoint || '-';
                    }
                  })();

            return `
              <div class="card" style="${isActive ? 'border-color:var(--text-secondary);' : ''}">
                <div class="row">
                  <div style="cursor:pointer;flex:1;min-width:0;" data-activate-profile="${escapeHtml(p.id)}">
                    <div style="display:flex;align-items:center;gap:6px;">
                      <span class="site-dot ${isActive ? 'active' : ''}"></span>
                      <strong style="font-size:13px;">${escapeHtml(p.name)}</strong>
                      ${isActive ? `<span class="mcp-badge">${escapeHtml(t(locale, 'activeModelBadge'))}</span>` : ''}
                    </div>
                    <div class="muted" style="font-size:11px;padding-left:12px;">${escapeHtml(subtitle)}</div>
                  </div>
                  <div style="display:flex;gap:4px;">
                    <button class="mini-btn" data-edit-profile="${escapeHtml(p.id)}">${iconSvg(Icons.Pencil, { size: 12 })}</button>
                    ${profiles.length > 1 ? `<button class="mini-btn" data-delete-profile="${escapeHtml(p.id)}">${iconSvg(Icons.Trash2, { size: 12 })}</button>` : ''}
                  </div>
                </div>
                ${
                  p.mode !== 'chrome-builtin'
                    ? `<div class="preset-row">
                         ${enabledModels
                           .map(
                             (m) => `
                           <button class="pill-toggle ${isActive && m === state.aiConfig.model ? 'active' : ''}" data-pick-provider-model="${escapeHtml(p.id)}" data-model-name="${escapeHtml(m)}">
                             ${escapeHtml(m)}
                           </button>
                         `,
                           )
                           .join('')}
                       </div>`
                    : ''
                }
              </div>
            `;
          })
          .join('')}
      </div>
    `;

    const activateAndSave = async (picked: ModelProfile, selectedModel?: string) => {
      const chosenModel = selectedModel ?? picked.model;
      picked.model = chosenModel;
      state.aiConfig.activeProfileId = picked.id;
      state.aiConfig.mode = picked.mode;
      state.aiConfig.endpoint = picked.endpoint;
      state.aiConfig.model = chosenModel;
      state.aiConfig.apiKey = picked.apiKey;
      await chrome.runtime.sendMessage({
        type: 'SAVE_SETTINGS',
        locale: state.locale,
        theme: state.theme,
        aiConfig: state.aiConfig,
      });
      await render();
    };

    document.getElementById('openAddProfileBtn')?.addEventListener('click', () => {
      editingProfileId = 'new';
      draftEditProfile = {
        id: `profile-${Date.now()}`,
        name: 'DeepSeek',
        mode: 'local-openai',
        endpoint: 'https://api.deepseek.com/v1/chat/completions',
        model: 'deepseek-chat',
        models: ['deepseek-chat', 'deepseek-reasoner'],
        apiKey: '',
      };
      fetchedModelPool = ['deepseek-chat', 'deepseek-reasoner'];
      viewMode = 'settings-ai-edit';
      void render();
    });

    mainViewEl.querySelectorAll<HTMLButtonElement>('[data-edit-profile]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const found = profiles.find((p) => p.id === btn.dataset.editProfile);
        if (!found) return;
        editingProfileId = found.id;
        draftEditProfile = {
          ...found,
          models: [...(found.models && found.models.length > 0 ? found.models : [found.model])],
        };
        fetchedModelPool = [...(draftEditProfile.models ?? [])];
        viewMode = 'settings-ai-edit';
        void render();
      });
    });

    mainViewEl.querySelectorAll<HTMLElement>('[data-activate-profile]').forEach((el) => {
      el.addEventListener('click', async () => {
        const picked = profiles.find((p) => p.id === el.dataset.activateProfile);
        if (picked) await activateAndSave(picked);
      });
    });

    mainViewEl.querySelectorAll<HTMLButtonElement>('[data-pick-provider-model]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const picked = profiles.find((p) => p.id === btn.dataset.pickProviderModel);
        if (picked) await activateAndSave(picked, btn.dataset.modelName);
      });
    });

    mainViewEl.querySelectorAll<HTMLButtonElement>('[data-delete-profile]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const remaining = profiles.filter((p) => p.id !== btn.dataset.deleteProfile);
        state.aiConfig.profiles = remaining;
        if (state.aiConfig.activeProfileId === btn.dataset.deleteProfile && remaining[0]) {
          await activateAndSave(remaining[0]);
          return;
        }
        await chrome.runtime.sendMessage({
          type: 'SAVE_SETTINGS',
          locale: state.locale,
          theme: state.theme,
          aiConfig: state.aiConfig,
        });
        await render();
      });
    });
  } else if (viewMode === 'settings-ai-edit') {
    const profiles = state.aiConfig.profiles ?? [];
    const draft = draftEditProfile ?? {
      id: `profile-${Date.now()}`,
      name: 'Custom Relay',
      mode: 'local-openai' as AIMode,
      endpoint: '',
      model: '',
      models: [],
      apiKey: '',
    };
    const enabledSet = new Set(draft.models ?? []);
    const allKnownModels = Array.from(new Set([...(draft.models ?? []), ...fetchedModelPool])).filter(Boolean);

    mainViewEl.innerHTML = `
      ${renderDrawerHeader(editingProfileId === 'new' ? t(locale, 'addProfileBtn') : draft.name)}
      <div class="drawer-scroll">
        <div class="card">
          <div class="field-group">
            <div class="field-label">${escapeHtml(t(locale, 'aiPresetsLabel'))}</div>
            <div class="preset-row">
              <button class="preset-chip" data-preset="chrome">Chrome Built-in</button>
              <button class="preset-chip" data-preset="deepseek">DeepSeek</button>
              <button class="preset-chip" data-preset="openai">OpenAI</button>
              <button class="preset-chip" data-preset="gemini">Gemini</button>
              <button class="preset-chip" data-preset="openrouter">OpenRouter</button>
              <button class="preset-chip" data-preset="qwen">Qwen</button>
              <button class="preset-chip" data-preset="ollama">Ollama</button>
            </div>
          </div>
          <div class="field-group">
            <label class="field-label">${escapeHtml(t(locale, 'profileNameLabel'))}</label>
            <input id="profileNameInput" type="text" value="${escapeHtml(draft.name)}" />
          </div>
          <div id="remoteFieldsWrap" style="display:${draft.mode === 'chrome-builtin' ? 'none' : 'flex'};flex-direction:column;gap:10px;">
            <div class="field-group">
              <label class="field-label">${escapeHtml(t(locale, 'aiEndpointLabel'))}</label>
              <input id="aiEndpointInput" type="text" value="${escapeHtml(draft.endpoint)}" placeholder="https://api.example.com/v1" />
            </div>
            <div class="field-group">
              <label class="field-label">${escapeHtml(t(locale, 'aiApiKeyLabel'))}</label>
              <input id="aiApiKeyInput" type="password" value="${escapeHtml(draft.apiKey)}" placeholder="sk-..." />
            </div>
            <div class="field-group">
              <div class="row">
                <label class="field-label">${escapeHtml(t(locale, 'enabledModelsLabel'))}</label>
                <button id="fetchModelsBtn" class="mini-btn">${iconSvg(Icons.RefreshCw, { size: 11 })} ${escapeHtml(t(locale, 'fetchModelsBtn'))}</button>
              </div>
              <input id="addManualModelInput" type="text" placeholder="${escapeHtml(t(locale, 'addModelPlaceholder'))}" />
              <div class="preset-row" style="max-height:140px;overflow-y:auto;">
                ${allKnownModels
                  .map(
                    (m) => `
                  <button class="pill-toggle ${enabledSet.has(m) ? 'active' : ''}" data-toggle-model="${escapeHtml(m)}">
                    ${enabledSet.has(m) ? iconSvg(Icons.Check, { size: 11 }) : iconSvg(Icons.Plus, { size: 11 })}
                    <span>${escapeHtml(m)}</span>
                  </button>
                `,
                  )
                  .join('')}
              </div>
            </div>
          </div>
          <div class="row">
            <div style="display:flex;gap:6px;">
              <button id="saveProfileBtn" class="btn">${escapeHtml(t(locale, 'saveSettings'))}</button>
              <button id="testAiBtn" class="btn secondary">${escapeHtml(t(locale, 'aiTestConnection'))}</button>
            </div>
            <span id="settingsFeedback" class="muted"></span>
          </div>
        </div>
      </div>
    `;

    const syncInputsToDraft = () => {
      draft.name = (document.getElementById('profileNameInput') as HTMLInputElement).value.trim() || 'Custom';
      if (draft.mode !== 'chrome-builtin') {
        draft.endpoint = (document.getElementById('aiEndpointInput') as HTMLInputElement).value.trim();
        draft.apiKey = (document.getElementById('aiApiKeyInput') as HTMLInputElement).value;
      }
      draftEditProfile = draft;
    };

    mainViewEl.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = btn.dataset.preset;
        if (preset === 'chrome') {
          draft.name = 'Chrome Built-in AI';
          draft.mode = 'chrome-builtin';
          draft.endpoint = '';
          draft.model = 'gemini-nano';
          draft.models = ['gemini-nano'];
          fetchedModelPool = ['gemini-nano'];
        } else {
          draft.mode = 'local-openai';
          if (preset === 'deepseek') {
            draft.name = 'DeepSeek';
            draft.endpoint = 'https://api.deepseek.com/v1/chat/completions';
            draft.models = ['deepseek-chat', 'deepseek-reasoner'];
          } else if (preset === 'openai') {
            draft.name = 'OpenAI';
            draft.endpoint = 'https://api.openai.com/v1/chat/completions';
            draft.models = ['gpt-4o-mini', 'gpt-4o'];
          } else if (preset === 'gemini') {
            draft.name = 'Gemini';
            draft.endpoint = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
            draft.models = ['gemini-2.5-flash', 'gemini-2.5-pro'];
          } else if (preset === 'openrouter') {
            draft.name = 'OpenRouter';
            draft.endpoint = 'https://openrouter.ai/api/v1/chat/completions';
            draft.models = ['anthropic/claude-sonnet-4', 'openai/gpt-4o-mini'];
          } else if (preset === 'qwen') {
            draft.name = 'Qwen';
            draft.endpoint = 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
            draft.models = ['qwen-plus', 'qwen-turbo'];
          } else if (preset === 'ollama') {
            draft.name = 'Ollama';
            draft.endpoint = 'http://localhost:11434/v1/chat/completions';
            draft.models = ['qwen2.5:7b'];
          }
          draft.model = draft.models?.[0] ?? '';
          fetchedModelPool = [...(draft.models ?? [])];
        }
        draftEditProfile = draft;
        void render();
      });
    });

    document.getElementById('addManualModelInput')?.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      syncInputsToDraft();
      const val = (e.target as HTMLInputElement).value.trim();
      if (!val) return;
      if (!draft.models?.includes(val)) draft.models = [...(draft.models ?? []), val];
      if (!fetchedModelPool.includes(val)) fetchedModelPool.push(val);
      if (!draft.model) draft.model = val;
      void render();
    });

    mainViewEl.querySelectorAll<HTMLButtonElement>('[data-toggle-model]').forEach((btn) => {
      btn.addEventListener('click', () => {
        syncInputsToDraft();
        const m = btn.dataset.toggleModel ?? '';
        const list = draft.models ?? [];
        if (list.includes(m)) {
          if (list.length > 1) {
            draft.models = list.filter((x) => x !== m);
            if (draft.model === m) draft.model = draft.models[0];
          }
        } else {
          draft.models = [...list, m];
          if (!draft.model) draft.model = m;
        }
        void render();
      });
    });

    document.getElementById('fetchModelsBtn')?.addEventListener('click', async () => {
      syncInputsToDraft();
      const fb = document.getElementById('settingsFeedback');
      if (fb) fb.textContent = t(locale, 'fetchingModels');
      try {
        const fetched = await fetchAvailableModels(draft.endpoint, draft.apiKey);
        fetchedModelPool = Array.from(new Set([...fetchedModelPool, ...fetched]));
        if ((draft.models?.length ?? 0) === 0 && fetched[0]) {
          draft.models = [fetched[0]];
          draft.model = fetched[0];
        }
        await render();
      } catch (err) {
        if (fb) fb.textContent = `${t(locale, 'aiTestFail')}: ${err instanceof Error ? err.message : ''}`;
      }
    });

    document.getElementById('saveProfileBtn')?.addEventListener('click', async () => {
      syncInputsToDraft();
      const enabledModels = draft.models && draft.models.length > 0 ? draft.models : [draft.model || 'deepseek-chat'];
      const finalized: ModelProfile = {
        ...draft,
        models: enabledModels,
        model: enabledModels.includes(draft.model) ? draft.model : enabledModels[0],
      };
      const nextProfiles = profiles.some((p) => p.id === finalized.id)
        ? profiles.map((p) => (p.id === finalized.id ? finalized : p))
        : [...profiles, finalized];

      editingProfileId = null;
      draftEditProfile = null;
      viewMode = 'settings-ai';
      await chrome.runtime.sendMessage({
        type: 'SAVE_SETTINGS',
        locale: state.locale,
        theme: state.theme,
        aiConfig: {
          ...finalized,
          profiles: nextProfiles,
          activeProfileId: finalized.id,
        },
      });
      await render();
    });

    document.getElementById('testAiBtn')?.addEventListener('click', async () => {
      syncInputsToDraft();
      const fb = document.getElementById('settingsFeedback');
      if (fb) fb.textContent = t(locale, 'aiTesting');
      try {
        if (draft.mode === 'chrome-builtin') {
          const ok = await isChromeBuiltInAIAvailable();
          if (fb) fb.textContent = ok ? t(locale, 'aiTestOk') : t(locale, 'aiTestFail');
          return;
        }
        await runLocalPrompt(
          { ...state.aiConfig, mode: draft.mode, endpoint: draft.endpoint, model: draft.models?.[0] || draft.model, apiKey: draft.apiKey },
          'Reply with OK.',
          'ping',
        );
        if (fb) fb.textContent = t(locale, 'aiTestOk');
      } catch (err) {
        if (fb) fb.textContent = `${t(locale, 'aiTestFail')}: ${err instanceof Error ? err.message : ''}`;
      }
    });
  } else {
    const builtinIds = new Set(BUILTIN_RECIPES.map((b) => b.id));
    const customRecipes = state.recipes.filter((r) => !builtinIds.has(r.id));

    mainViewEl.innerHTML = `
      ${renderDrawerHeader(t(locale, 'importTitle'))}
      <div class="drawer-scroll">
        <div class="card">
          <div class="muted">${escapeHtml(t(locale, 'importDesc'))}</div>
          <input id="recipeFileInput" type="file" accept=".json,application/json" style="display:none;" />
          <div class="row">
            <button id="chooseFileBtn" class="btn secondary">${iconSvg(Icons.FileText, { size: 13 })} ${escapeHtml(t(locale, 'importFileBtn'))}</button>
            <span id="importFeedback" class="muted"></span>
          </div>
          <textarea id="recipeJsonInput" class="code-area" placeholder='{"specVersion":"1.0.0","id":"example.com",...}'></textarea>
          <div class="row">
            <button id="importJsonBtn" class="btn secondary">${escapeHtml(t(locale, 'importBtn'))}</button>
          </div>
          <div class="row">
            <input id="recipeUrlInput" type="text" placeholder="https://raw.githubusercontent.com/.../recipe.json" />
            <button id="importUrlBtn" class="btn secondary">${escapeHtml(t(locale, 'fetchBtn'))}</button>
          </div>
        </div>
        <div class="card">
          <div class="field-label">${escapeHtml(t(locale, 'customPacksTitle'))} (${customRecipes.length})</div>
          ${
            customRecipes.length === 0
              ? `<div class="muted">${escapeHtml(t(locale, 'noCustomPacks'))}</div>`
              : customRecipes
                  .map(
                    (r) => `
                <div class="row" style="padding:4px 0;border-top:1px solid var(--border);">
                  <div>
                    <strong style="font-size:12px;">${escapeHtml(r.name)}</strong>
                    <div class="muted" style="font-size:11px;">${escapeHtml(r.match.hosts.join(', '))} · ${r.tools.length} tools</div>
                  </div>
                  <button class="mini-btn" data-delete-custom="${escapeHtml(r.id)}" title="${escapeHtml(t(locale, 'deleteBtn'))}">${iconSvg(Icons.Trash2, { size: 12 })}</button>
                </div>
              `,
                  )
                  .join('')
          }
        </div>
      </div>
    `;

    const importRawJson = async (rawJson: string) => {
      const fb = document.getElementById('importFeedback');
      const res = (await chrome.runtime.sendMessage({ type: 'IMPORT_RECIPE_JSON', rawJson })) as {
        ok: boolean;
        errors?: string[];
      };
      if (res.ok) {
        await render();
        const nextFb = document.getElementById('importFeedback');
        if (nextFb) nextFb.textContent = 'OK';
      } else if (fb) {
        fb.textContent = res.errors?.join('; ') ?? 'Failed';
      }
    };

    const fileInput = document.getElementById('recipeFileInput') as HTMLInputElement;
    document.getElementById('chooseFileBtn')?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      await importRawJson(await file.text());
    });

    document.getElementById('importJsonBtn')?.addEventListener('click', async () => {
      await importRawJson((document.getElementById('recipeJsonInput') as HTMLTextAreaElement).value);
    });

    document.getElementById('importUrlBtn')?.addEventListener('click', async () => {
      const urlInput = (document.getElementById('recipeUrlInput') as HTMLInputElement).value.trim();
      const fb = document.getElementById('importFeedback');
      if (!urlInput) return;
      const res = (await chrome.runtime.sendMessage({ type: 'INSTALL_RECIPE_FROM_URL', url: urlInput })) as {
        ok: boolean;
        errors?: string[];
      };
      if (res.ok) {
        await render();
        const nextFb = document.getElementById('importFeedback');
        if (nextFb) nextFb.textContent = 'OK';
      } else if (fb) {
        fb.textContent = res.errors?.join('; ') ?? 'Failed';
      }
    });

    mainViewEl.querySelectorAll<HTMLButtonElement>('[data-delete-custom]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await chrome.runtime.sendMessage({ type: 'DELETE_RECIPE', recipeId: btn.dataset.deleteCustom ?? '' });
        await render();
      });
    });
  }

  document.getElementById('backToChatBtn')?.addEventListener('click', () => {
    if (viewMode === 'settings-ai-edit') {
      viewMode = 'settings-ai';
    } else if (
      viewMode === 'settings-ai' ||
      viewMode === 'settings-webmcp' ||
      viewMode === 'settings-monitors' ||
      viewMode === 'settings-import'
    ) {
      viewMode = 'settings';
    } else {
      viewMode = 'chat';
    }
    void render();
  });
}

sitePillBtn.addEventListener('click', () => {
  viewMode = viewMode === 'current-page' ? 'chat' : 'current-page';
  void render();
});

historyBtn.addEventListener('click', () => {
  viewMode = viewMode === 'history' ? 'chat' : 'history';
  void render();
});

settingsBtn.addEventListener('click', () => {
  viewMode = viewMode === 'settings' ? 'chat' : 'settings';
  void render();
});

newChatBtn.addEventListener('click', async () => {
  const state = cachedState ?? (await fetchState());
  const host = getHostname(activeUrl);
  const created: ChatSession = {
    id: `chat-${Date.now()}`,
    title: host,
    host,
    updatedAt: Date.now(),
    messages: [],
  };
  state.chatSessions.unshift(created);
  state.activeSessionId = created.id;
  attachedTools = [];
  await persistSessions(state);
  viewMode = 'chat';
  await render();
});

function refreshOnTabChange(): void {
  if (activeAbort) return;
  const draftText = (document.getElementById('chatInput') as HTMLTextAreaElement | null)?.value ?? '';
  void render().then(() => {
    if (draftText && viewMode === 'chat') {
      const nextInput = document.getElementById('chatInput') as HTMLTextAreaElement | null;
      if (nextInput) nextInput.value = draftText;
    }
  });
}

chrome.tabs.onActivated.addListener(() => {
  refreshOnTabChange();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId === activeTabId && (changeInfo.url || changeInfo.status === 'complete')) {
    refreshOnTabChange();
  }
});

void render();
