export interface TemplateContext {
  args: Record<string, unknown>;
  vars: Record<string, unknown>;
}

function getPath(root: Record<string, unknown>, path: string): unknown {
  const segments = path.split('.');
  let current: unknown = root;
  for (const segment of segments) {
    if (typeof current !== 'object' || current === null || !(segment in current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

/**
 * Resolve `{{args.foo}}` and `{{vars.bar}}` placeholders recursively.
 * When a string is an exact single expression like `"{{vars.items}}"`, returns the raw value (object/array/primitive).
 */
export function resolveTemplate(value: unknown, ctx: TemplateContext): unknown {
  if (typeof value === 'string') {
    const exactMatch = /^\{\{\s*(args|input|vars)\.([a-zA-Z0-9_.]+)\s*\}\}$/.exec(value);
    if (exactMatch) {
      const root = exactMatch[1] === 'vars' ? ctx.vars : ctx.args;
      return getPath(root, exactMatch[2]) ?? null;
    }

    return value.replace(/\{\{\s*(args|input|vars)\.([a-zA-Z0-9_.]+)\s*\}\}/g, (_match, scope: string, keyPath: string) => {
      const root = scope === 'vars' ? ctx.vars : ctx.args;
      const resolved = getPath(root, keyPath);
      if (resolved === undefined || resolved === null) return '';
      if (typeof resolved === 'object') return JSON.stringify(resolved);
      return String(resolved);
    });
  }

  if (Array.isArray(value)) {
    return value.map((item) => resolveTemplate(item, ctx));
  }

  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = resolveTemplate(v, ctx);
    }
    return out;
  }

  return value;
}
