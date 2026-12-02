import assert from 'node:assert/strict';
import test from 'node:test';

import { BUILTIN_RECIPES } from '../lib/builtin-recipes.ts';
import { findMatchingRecipes, matchHost } from '../lib/host-matcher.ts';
import { isToolReadOnly, validateRecipe } from '../lib/schema-validator.ts';
import { resolveTemplate } from '../lib/template.ts';

test('all builtin recipes pass schema validation', () => {
  assert.ok(BUILTIN_RECIPES.length >= 4);
  for (const recipe of BUILTIN_RECIPES) {
    const result = validateRecipe(recipe);
    assert.equal(result.valid, true, `Expected ${recipe.id} to be valid: ${result.errors.join(', ')}`);
  }
});

test('validateRecipe rejects disallowed actions such as eval', () => {
  const bad = {
    specVersion: '1.0.0',
    id: 'bad.example.com',
    name: 'Bad Recipe',
    version: '1.0.0',
    description: 'Should fail validation',
    match: { hosts: ['bad.example.com'] },
    tools: [
      {
        name: 'run_js',
        description: 'Unsafe eval attempt',
        inputSchema: { type: 'object', properties: {} },
        steps: [{ action: 'eval', value: 'alert(1)' }],
      },
    ],
  };

  const result = validateRecipe(bad);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.includes('not an allowed declarative action')));
});

test('matchHost supports exact and wildcard subdomains', () => {
  assert.equal(matchHost('en.wikipedia.org', '*.wikipedia.org'), true);
  assert.equal(matchHost('wikipedia.org', '*.wikipedia.org'), true);
  assert.equal(matchHost('evilwikipedia.org', '*.wikipedia.org'), false);
  assert.equal(matchHost('github.com', 'github.com'), true);
});

test('findMatchingRecipes respects disabled recipe ids', () => {
  const matched = findMatchingRecipes(BUILTIN_RECIPES, 'https://github.com/2019-02-18/WebMCP-DevTools');
  assert.equal(matched.length, 1);
  assert.equal(matched[0].id, 'github.com');

  const disabled = findMatchingRecipes(
    BUILTIN_RECIPES,
    'https://github.com/2019-02-18/WebMCP-DevTools',
    new Set(['github.com']),
  );
  assert.equal(disabled.length, 0);
});

test('resolveTemplate interpolates args, input alias, and vars including structured values', () => {
  const out = resolveTemplate(
    {
      url: 'https://github.com/search?q={{args.query}}',
      baidu: 'https://www.baidu.com/s?wd={{input.query}}',
      items: '{{vars.items}}',
    },
    {
      args: { query: 'webmcp' },
      vars: { items: [{ title: 'Test' }] },
    },
  );

  assert.deepEqual(out, {
    url: 'https://github.com/search?q=webmcp',
    baidu: 'https://www.baidu.com/s?wd=webmcp',
    items: [{ title: 'Test' }],
  });
});

test('isToolReadOnly detects mutating and confirmation-required tools', () => {
  const gh = BUILTIN_RECIPES.find((r) => r.id === 'github.com');
  const yt = BUILTIN_RECIPES.find((r) => r.id === 'youtube.com');
  assert.ok(gh && yt);
  assert.equal(isToolReadOnly(gh.tools[0]), true);
  assert.equal(isToolReadOnly(yt.tools[1]), false);
});
