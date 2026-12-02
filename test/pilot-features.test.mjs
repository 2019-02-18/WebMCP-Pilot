import assert from 'node:assert/strict';
import test from 'node:test';

import { resolveLocale, t } from '../lib/i18n.ts';
import { normalizeChatEndpoint, parseToolPlan } from '../lib/local-ai.ts';
import { renderMarkdownToHtml } from '../lib/markdown-render.ts';
import { formatResultAsCsv, formatResultAsMarkdown } from '../lib/result-formatter.ts';

test('resolveLocale selects zh-CN for Chinese browser languages and respects explicit override', () => {
  assert.equal(resolveLocale('auto', 'zh-CN'), 'zh-CN');
  assert.equal(resolveLocale('auto', 'zh-TW'), 'zh-CN');
  assert.equal(resolveLocale('auto', 'en-US'), 'en');
  assert.equal(resolveLocale('en', 'zh-CN'), 'en');
  assert.equal(t('zh-CN', 'pageToolsReady', { count: 3 }), '3 个当前页工具');
});

test('formatResultAsMarkdown renders tables for object arrays', () => {
  const md = formatResultAsMarkdown([
    { title: 'Story A', url: 'https://a.com' },
    { title: 'Story B', url: 'https://b.com' },
  ]);
  assert.ok(md.includes('| title | url |'));
  assert.ok(md.includes('| Story A | https://a.com |'));
});

test('formatResultAsCsv generates UTF-8 BOM CSV with proper escaping', () => {
  const csv = formatResultAsCsv([{ name: 'Item, 1', note: 'Line "A"' }]);
  assert.ok(csv.startsWith('\uFEFFname,note\n'));
  assert.ok(csv.includes('"Item, 1","Line ""A"""'));
});

test('parseToolPlan extracts JSON tool plan from fenced LLM output', () => {
  const plan = parseToolPlan('```json\n{"tool": "hn_list_stories", "args": {"limit": 10}}\n```');
  assert.deepEqual(plan, { tool: 'hn_list_stories', args: { limit: 10 } });
  assert.equal(parseToolPlan('not json at all'), null);
});

test('renderMarkdownToHtml renders markdown safely without raw HTML injection', () => {
  const html = renderMarkdownToHtml('# Hello\n- **Bold** item `<script>alert(1)</script>`');
  assert.ok(html.includes('<h3 class="md-h">Hello</h3>'));
  assert.ok(html.includes('<strong>Bold</strong>'));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;'));
});

test('renderMarkdownToHtml renders markdown tables, blockquotes, and fenced code blocks', () => {
  const md = [
    '> Quote line',
    '',
    '| Name | Role |',
    '| :-- | --: |',
    '| Alice | **Admin** |',
    '',
    '```ts',
    'const x = 1;',
    '```',
  ].join('\n');
  const html = renderMarkdownToHtml(md);
  assert.ok(html.includes('<blockquote class="md-quote">Quote line</blockquote>'));
  assert.ok(html.includes('<table class="data-table">'));
  assert.ok(html.includes('<th>Name</th>'));
  assert.ok(html.includes('<td><strong>Admin</strong></td>'));
  assert.ok(html.includes('<span class="md-code-lang">ts</span>'));
  assert.ok(html.includes('md-code-copy'));
  assert.ok(html.includes('tok-kw'));
});

test('normalizeChatEndpoint appends /v1/chat/completions or /chat/completions when omitted', () => {
  assert.equal(normalizeChatEndpoint('https://api.deepseek.com'), 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(normalizeChatEndpoint('https://api.openai.com/v1/'), 'https://api.openai.com/v1/chat/completions');
  assert.equal(
    normalizeChatEndpoint('https://generativelanguage.googleapis.com/v1beta/openai'),
    'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  );
  assert.equal(
    normalizeChatEndpoint('http://localhost:11434/v1/chat/completions'),
    'http://localhost:11434/v1/chat/completions',
  );
});
