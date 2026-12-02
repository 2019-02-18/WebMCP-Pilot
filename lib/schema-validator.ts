import type { RecipeActionType, RecipeStep, RecipeTool, WebMCPRecipe } from './types';

export const ALLOWED_ACTIONS: ReadonlySet<RecipeActionType> = new Set([
  'extractText',
  'extractAttribute',
  'extractTable',
  'extractList',
  'extractLinks',
  'click',
  'fill',
  'select',
  'waitFor',
  'scroll',
  'pressKey',
  'navigate',
  'pageInfo',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  recipe?: WebMCPRecipe;
}

/** Validate an untrusted recipe JSON payload against the WebMCP Recipe v1.0.0 spec. */
export function validateRecipe(input: unknown): ValidationResult {
  const errors: string[] = [];

  if (!isRecord(input)) {
    return { valid: false, errors: ['Recipe must be a JSON object'] };
  }

  if (input.specVersion !== '1.0.0') {
    errors.push('specVersion must be "1.0.0"');
  }
  if (typeof input.id !== 'string' || !/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(input.id)) {
    errors.push('id must be a lowercase domain-style identifier (e.g. "github.com")');
  }
  if (typeof input.name !== 'string' || input.name.trim().length < 2) {
    errors.push('name must be at least 2 characters');
  }
  if (typeof input.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(input.version)) {
    errors.push('version must follow semver (e.g. "1.0.0")');
  }
  if (typeof input.description !== 'string' || input.description.trim().length < 5) {
    errors.push('description must be at least 5 characters');
  }

  if (!isRecord(input.match) || !Array.isArray(input.match.hosts) || input.match.hosts.length === 0) {
    errors.push('match.hosts must be a non-empty array of host patterns');
  } else if (input.match.hosts.some((h) => typeof h !== 'string' || h.trim().length === 0)) {
    errors.push('match.hosts must only contain non-empty strings');
  }

  if (!Array.isArray(input.tools) || input.tools.length === 0) {
    errors.push('tools must be a non-empty array');
  } else {
    input.tools.forEach((tool, idx) => validateTool(tool, idx, errors));
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    recipe: input as unknown as WebMCPRecipe,
  };
}

function validateTool(tool: unknown, index: number, errors: string[]): void {
  const prefix = `tools[${index}]`;
  if (!isRecord(tool)) {
    errors.push(`${prefix} must be an object`);
    return;
  }

  if (typeof tool.name !== 'string' || !/^[a-z][a-z0-9_]*$/.test(tool.name)) {
    errors.push(`${prefix}.name must be snake_case`);
  }
  if (typeof tool.description !== 'string' || tool.description.trim().length < 5) {
    errors.push(`${prefix}.description must be at least 5 characters`);
  }
  if (!isRecord(tool.inputSchema) || tool.inputSchema.type !== 'object' || !isRecord(tool.inputSchema.properties)) {
    errors.push(`${prefix}.inputSchema must be a JSON Schema object with properties`);
  }
  if (!Array.isArray(tool.steps) || tool.steps.length === 0) {
    errors.push(`${prefix}.steps must be a non-empty array`);
  } else {
    tool.steps.forEach((step, sIdx) => validateStep(step, `${prefix}.steps[${sIdx}]`, errors));
  }
}

function validateStep(step: unknown, prefix: string, errors: string[]): void {
  if (!isRecord(step)) {
    errors.push(`${prefix} must be an object`);
    return;
  }
  const action = step.action;
  if (typeof action !== 'string' || !ALLOWED_ACTIONS.has(action as RecipeActionType)) {
    errors.push(`${prefix}.action "${String(action)}" is not an allowed declarative action`);
  }
  if (step.saveAs !== undefined && (typeof step.saveAs !== 'string' || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(step.saveAs))) {
    errors.push(`${prefix}.saveAs must be a valid identifier`);
  }
}

export function isToolReadOnly(tool: RecipeTool): boolean {
  if (tool.annotations?.requiresConfirmation === true) return false;
  if (tool.annotations?.destructiveHint === true) return false;
  return tool.annotations?.readOnlyHint ?? true;
}

export function isStepMutating(step: RecipeStep): boolean {
  return step.action === 'click' || step.action === 'fill' || step.action === 'select' || step.action === 'pressKey';
}
