import { resolveTemplate, type TemplateContext } from './template';
import type { RecipeStep, RecipeTool } from './types';

function queryOne(selector: string): Element | null {
  return document.querySelector(selector);
}

function queryMany(selector: string, limit = 100): Element[] {
  return Array.from(document.querySelectorAll(selector)).slice(0, limit);
}

function readElementText(el: Element): string {
  if (el instanceof HTMLElement && typeof el.innerText === 'string') {
    return el.innerText.trim();
  }
  return (el.textContent ?? '').trim();
}

function setNativeInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const prototype =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
  if (descriptor?.set) {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function waitForSelector(selector: string, timeoutMs = 5000): Promise<Element> {
  const existing = document.querySelector(selector);
  if (existing) return Promise.resolve(existing);

  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      observer.disconnect();
      reject(new Error(`Timed out waiting for selector "${selector}" after ${timeoutMs}ms`));
    }, timeoutMs);

    const observer = new MutationObserver(() => {
      const found = document.querySelector(selector);
      if (found) {
        window.clearTimeout(timer);
        observer.disconnect();
        resolve(found);
      }
    });

    observer.observe(document.documentElement, { childList: true, subtree: true });
  });
}

function extractTableData(table: Element, limit = 100): Array<Record<string, string>> {
  const rows = Array.from(table.querySelectorAll('tr')).slice(0, limit + 1);
  if (rows.length === 0) return [];

  const headerCells = Array.from(rows[0].querySelectorAll('th, td')).map(readElementText);
  const hasExplicitHeader = rows[0].querySelectorAll('th').length > 0;
  const dataRows = hasExplicitHeader ? rows.slice(1) : rows;
  const headers = hasExplicitHeader
    ? headerCells.map((h, i) => h || `col_${i}`)
    : headerCells.map((_, i) => `col_${i}`);

  return dataRows.map((row) => {
    const cells = Array.from(row.querySelectorAll('th, td'));
    const record: Record<string, string> = {};
    cells.forEach((cell, idx) => {
      const key = headers[idx] ?? `col_${idx}`;
      record[key] = readElementText(cell);
    });
    return record;
  });
}

async function executeStep(step: RecipeStep, ctx: TemplateContext): Promise<unknown> {
  const selector = step.selector ? String(resolveTemplate(step.selector, ctx)) : undefined;
  const limit = step.limit ?? 50;

  switch (step.action) {
    case 'pageInfo': {
      return {
        url: location.href,
        title: document.title,
        origin: location.origin,
        pathname: location.pathname,
      };
    }

    case 'extractText': {
      if (!selector) throw new Error('extractText requires selector');
      if (step.multiple) {
        return queryMany(selector, limit).map(readElementText).filter(Boolean);
      }
      const el = queryOne(selector);
      if (!el) {
        if (step.optional) return null;
        throw new Error(`Element not found: ${selector}`);
      }
      return readElementText(el);
    }

    case 'extractAttribute': {
      if (!selector || !step.attribute) throw new Error('extractAttribute requires selector and attribute');
      if (step.multiple) {
        return queryMany(selector, limit).map((el) => el.getAttribute(step.attribute ?? ''));
      }
      const el = queryOne(selector);
      if (!el) {
        if (step.optional) return null;
        throw new Error(`Element not found: ${selector}`);
      }
      return el.getAttribute(step.attribute);
    }

    case 'extractTable': {
      if (!selector) throw new Error('extractTable requires selector');
      const table = queryOne(selector);
      if (!table) {
        if (step.optional) return [];
        throw new Error(`Table not found: ${selector}`);
      }
      return extractTableData(table, limit);
    }

    case 'extractList': {
      if (!selector) throw new Error('extractList requires selector');
      const items = queryMany(selector, limit);
      if (!step.fields || Object.keys(step.fields).length === 0) {
        return items.map(readElementText).filter(Boolean);
      }
      return items.map((container) => {
        const record: Record<string, string | null> = {};
        for (const [fieldName, spec] of Object.entries(step.fields ?? {})) {
          const target = container.querySelector(spec.selector);
          if (!target) {
            record[fieldName] = null;
          } else if (spec.attribute) {
            record[fieldName] = target.getAttribute(spec.attribute);
          } else {
            record[fieldName] = readElementText(target);
          }
        }
        return record;
      });
    }

    case 'extractLinks': {
      if (!selector) throw new Error('extractLinks requires selector');
      return queryMany(selector, limit).map((el) => ({
        text: readElementText(el),
        href: el instanceof HTMLAnchorElement ? el.href : el.getAttribute('href'),
      }));
    }

    case 'click': {
      if (!selector) throw new Error('click requires selector');
      const el = queryOne(selector);
      if (!el) {
        if (step.optional) return false;
        throw new Error(`Click target not found: ${selector}`);
      }
      if (el instanceof HTMLElement) {
        el.click();
        return true;
      }
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return true;
    }

    case 'fill': {
      if (!selector) throw new Error('fill requires selector');
      const el = queryOne(selector);
      if (!el) {
        if (step.optional) return false;
        throw new Error(`Input target not found: ${selector}`);
      }
      const resolvedValue = String(resolveTemplate(step.value ?? '', ctx));
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        setNativeInputValue(el, resolvedValue);
        return true;
      }
      throw new Error(`Target is not an input or textarea: ${selector}`);
    }

    case 'select': {
      if (!selector) throw new Error('select requires selector');
      const el = queryOne(selector);
      if (!(el instanceof HTMLSelectElement)) {
        if (step.optional) return false;
        throw new Error(`Select element not found: ${selector}`);
      }
      el.value = String(resolveTemplate(step.value ?? '', ctx));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }

    case 'pressKey': {
      if (!selector || !step.key) throw new Error('pressKey requires selector and key');
      const el = queryOne(selector);
      if (!el) {
        if (step.optional) return false;
        throw new Error(`Key target not found: ${selector}`);
      }
      const key = String(resolveTemplate(step.key, ctx));
      el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      el.dispatchEvent(new KeyboardEvent('keypress', { key, bubbles: true, cancelable: true }));
      el.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }));
      if (key === 'Enter' && el instanceof HTMLInputElement && el.form) {
        el.form.requestSubmit();
      }
      return true;
    }

    case 'waitFor': {
      if (!selector) throw new Error('waitFor requires selector');
      await waitForSelector(selector, step.timeoutMs ?? 5000);
      return true;
    }

    case 'scroll': {
      if (selector) {
        queryOne(selector)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return true;
      }
      if (step.value === 'bottom') {
        window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      return true;
    }

    case 'navigate': {
      if (!step.url) throw new Error('navigate requires url');
      const targetUrl = new URL(String(resolveTemplate(step.url, ctx)), location.href);
      if (targetUrl.origin !== location.origin) {
        throw new Error(`Cross-origin navigation blocked for safety: ${targetUrl.origin}`);
      }
      location.assign(targetUrl.toString());
      return targetUrl.toString();
    }
  }
}

/** Execute a declarative RecipeTool in the active page DOM. */
export async function executeRecipeTool(tool: RecipeTool, args: Record<string, unknown> = {}): Promise<unknown> {
  const ctx: TemplateContext = { args, vars: {} };
  let lastResult: unknown = null;

  for (const step of tool.steps) {
    lastResult = await executeStep(step, ctx);
    if (step.saveAs) {
      ctx.vars[step.saveAs] = lastResult;
    }
  }

  if (tool.output !== undefined) {
    return resolveTemplate(tool.output, ctx);
  }
  return lastResult;
}
