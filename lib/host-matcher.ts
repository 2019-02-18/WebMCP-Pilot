import type { WebMCPRecipe } from './types';

/** Match a hostname against exact hosts or wildcard subdomain patterns like `*.wikipedia.org`. */
export function matchHost(hostname: string, pattern: string): boolean {
  const normalizedHost = hostname.toLowerCase();
  const normalizedPattern = pattern.toLowerCase().trim();

  if (normalizedPattern === '*') return true;
  if (normalizedPattern.startsWith('*.')) {
    const suffix = normalizedPattern.slice(2);
    return normalizedHost === suffix || normalizedHost.endsWith(`.${suffix}`);
  }
  return normalizedHost === normalizedPattern;
}

/** Check whether a recipe applies to a given URL. */
export function matchRecipeUrl(recipe: WebMCPRecipe, urlString: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const hostMatched = recipe.match.hosts.some((pattern) => matchHost(parsed.hostname, pattern));
  if (!hostMatched) return false;

  const pathPatterns = recipe.match.pathPatterns;
  if (!pathPatterns || pathPatterns.length === 0) {
    return true;
  }

  return pathPatterns.some((pattern) => {
    if (pattern.startsWith('^')) {
      try {
        return new RegExp(pattern).test(parsed.pathname);
      } catch {
        return false;
      }
    }
    return parsed.pathname.startsWith(pattern);
  });
}

/** Return all enabled recipes matching the given URL. */
export function findMatchingRecipes(
  recipes: WebMCPRecipe[],
  urlString: string,
  disabledIds: ReadonlySet<string> = new Set(),
): WebMCPRecipe[] {
  return recipes.filter((recipe) => !disabledIds.has(recipe.id) && matchRecipeUrl(recipe, urlString));
}
