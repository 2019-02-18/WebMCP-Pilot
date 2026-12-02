import type { LocalePreference } from './i18n';
import type { LocalAIConfig } from './local-ai';

export type ThemePreference = 'system' | 'light' | 'dark';

export type RecipeActionType =
  | 'extractText'
  | 'extractAttribute'
  | 'extractTable'
  | 'extractList'
  | 'extractLinks'
  | 'click'
  | 'fill'
  | 'select'
  | 'waitFor'
  | 'scroll'
  | 'pressKey'
  | 'navigate'
  | 'pageInfo';

export interface RecipeFieldSpec {
  selector: string;
  attribute?: string;
}

export interface RecipeStep {
  action: RecipeActionType;
  selector?: string;
  attribute?: string;
  value?: string | number | boolean;
  key?: string;
  url?: string;
  multiple?: boolean;
  limit?: number;
  timeoutMs?: number;
  fields?: Record<string, RecipeFieldSpec>;
  optional?: boolean;
  saveAs?: string;
}

export interface ToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  requiresConfirmation?: boolean;
}

export interface ToolInputSchema {
  type: 'object';
  properties: Record<string, Record<string, unknown>>;
  required?: string[];
}

export interface RecipeTool {
  name: string;
  title?: string;
  description: string;
  annotations?: ToolAnnotations;
  inputSchema: ToolInputSchema;
  steps: RecipeStep[];
  output?: unknown;
}

export interface RecipeMatch {
  hosts: string[];
  pathPatterns?: string[];
}

export interface RecipeAuthor {
  name: string;
  github?: string;
  url?: string;
}

export interface WebMCPRecipe {
  $schema?: string;
  specVersion: '1.0.0';
  id: string;
  name: string;
  version: string;
  description: string;
  author?: RecipeAuthor;
  homepage?: string;
  match: RecipeMatch;
  tools: RecipeTool[];
}

export interface RegistryToolSummary {
  name: string;
  title: string;
  description: string;
  readOnly: boolean;
}

export interface RegistryRecipeEntry {
  id: string;
  name: string;
  version: string;
  description: string;
  hosts: string[];
  path: string;
  tools: RegistryToolSummary[];
}

export interface RecipeRegistry {
  specVersion: '1.0.0';
  generatedAt: string;
  count: number;
  recipes: RegistryRecipeEntry[];
}

export interface RegistrySource {
  id: string;
  name: string;
  registryUrl: string;
  enabled: boolean;
}

export interface AuditLogEntry {
  id: string;
  timestamp: number;
  recipeId: string;
  toolName: string;
  url: string;
  status: 'success' | 'error' | 'denied';
  durationMs: number;
  error?: string;
}

export interface ChatToolCallRecord {
  toolName: string;
  toolTitle: string;
  args: Record<string, unknown>;
  status: 'running' | 'success' | 'error';
  durationMs?: number;
  result?: unknown;
  error?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  reasoningDurationMs?: number;
  timestamp: number;
  toolCall?: ChatToolCallRecord;
  toolCalls?: ChatToolCallRecord[];
  referencedTool?: string;
  referencedTools?: string[];
}

export interface ChatSession {
  id: string;
  title: string;
  host: string;
  updatedAt: number;
  messages: ChatMessage[];
}

export interface MonitorTask {
  id: string;
  name: string;
  url: string;
  toolName: string;
  intervalMinutes: number;
  jitterPercent: number;
  keywordFilter?: string;
  enabled: boolean;
  nextRunAt?: number;
  lastRunAt?: number;
  lastHash?: string;
  lastSummary?: string;
  lastError?: string;
  changeCount?: number;
}

export interface BridgeStateSnapshot {
  recipes: WebMCPRecipe[];
  disabledRecipeIds: string[];
  sources: RegistrySource[];
  cachedRegistry: RecipeRegistry | null;
  auditLogs: AuditLogEntry[];
  locale: LocalePreference;
  theme: ThemePreference;
  aiConfig: LocalAIConfig;
  chatSessions: ChatSession[];
  activeSessionId: string | null;
  monitors: MonitorTask[];
}
