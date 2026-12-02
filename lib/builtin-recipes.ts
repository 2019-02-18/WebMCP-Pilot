import type { WebMCPRecipe } from './types';

/** Offline seed recipes bundled with WebMCP Bridge so key sites work out of the box. */
export const BUILTIN_RECIPES: WebMCPRecipe[] = [
  {
    specVersion: '1.0.0',
    id: 'github.com',
    name: 'GitHub',
    version: '1.0.0',
    description: 'Extract repository metadata, issues/PR lists, README content, and trigger GitHub searches via WebMCP.',
    author: { name: 'WebMCP Bridge Contributors', github: '2019-02-18' },
    homepage: 'https://github.com',
    match: { hosts: ['github.com'] },
    tools: [
      {
        name: 'github_get_repo_overview',
        title: 'Get Repository Overview',
        description: 'Extract the current GitHub repository title, star count, and README text.',
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
        inputSchema: { type: 'object', properties: {} },
        steps: [
          { action: 'pageInfo', saveAs: 'page' },
          {
            action: 'extractText',
            selector: "[rel='author'], #repository-container-header .author a",
            optional: true,
            saveAs: 'owner',
          },
          {
            action: 'extractText',
            selector: "#repository-container-header strong a, strong[itemprop='name'] a, [data-testid='repo-name']",
            optional: true,
            saveAs: 'repoName',
          },
          {
            action: 'extractText',
            selector: "#repo-stars-counter-star, #repo-stars-counter-unstar, a[href$='/stargazers'] strong, a[href$='/stargazers'] span.Counter",
            optional: true,
            saveAs: 'stars',
          },
          { action: 'extractText', selector: 'article.markdown-body', optional: true, saveAs: 'readme' },
        ],
        output: {
          page: '{{vars.page}}',
          owner: '{{vars.owner}}',
          repoName: '{{vars.repoName}}',
          stars: '{{vars.stars}}',
          readme: '{{vars.readme}}',
        },
      },
      {
        name: 'github_list_issues_or_prs',
        title: 'List Issues or Pull Requests',
        description: 'Extract visible issue or pull request titles and links on a GitHub repository list page.',
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
        inputSchema: {
          type: 'object',
          properties: {
            limit: { type: 'number', description: 'Maximum number of items to return (default 50).' },
          },
        },
        steps: [
          {
            action: 'extractLinks',
            selector: "a[id^='issue_'], a[data-testid='issue-pr-title-link']",
            limit: 50,
            saveAs: 'items',
          },
        ],
        output: '{{vars.items}}',
      },
      {
        name: 'github_search',
        title: 'Search GitHub',
        description: 'Navigate to GitHub global search results for a query.',
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'GitHub search query.' },
          },
          required: ['query'],
        },
        steps: [{ action: 'navigate', url: 'https://github.com/search?q={{args.query}}' }],
        output: { navigatedTo: 'https://github.com/search?q={{args.query}}' },
      },
    ],
  },
  {
    specVersion: '1.0.0',
    id: 'news.ycombinator.com',
    name: 'Hacker News',
    version: '1.0.0',
    description: 'Extract frontpage stories and comment threads from Hacker News.',
    author: { name: 'WebMCP Bridge Contributors', github: '2019-02-18' },
    homepage: 'https://news.ycombinator.com',
    match: { hosts: ['news.ycombinator.com'] },
    tools: [
      {
        name: 'hn_list_stories',
        title: 'List Hacker News Stories',
        description: 'Extract story titles and links currently visible on Hacker News.',
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
        inputSchema: { type: 'object', properties: {} },
        steps: [
          {
            action: 'extractList',
            selector: 'tr.athing',
            limit: 30,
            fields: {
              title: { selector: 'span.titleline > a' },
              url: { selector: 'span.titleline > a', attribute: 'href' },
            },
            saveAs: 'stories',
          },
        ],
        output: '{{vars.stories}}',
      },
      {
        name: 'hn_get_comments',
        title: 'Get Discussion Comments',
        description: 'Extract top comments from the current Hacker News item page.',
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
        inputSchema: { type: 'object', properties: {} },
        steps: [
          {
            action: 'extractList',
            selector: 'tr.comtr',
            limit: 50,
            fields: {
              author: { selector: 'a.hnuser' },
              text: { selector: 'div.commtext' },
            },
            saveAs: 'comments',
          },
        ],
        output: '{{vars.comments}}',
      },
    ],
  },
  {
    specVersion: '1.0.0',
    id: 'youtube.com',
    name: 'YouTube',
    version: '1.0.0',
    description: 'Inspect video metadata, channel info, and control playback on YouTube.',
    author: { name: 'WebMCP Bridge Contributors', github: '2019-02-18' },
    homepage: 'https://www.youtube.com',
    match: { hosts: ['www.youtube.com', 'youtube.com'] },
    tools: [
      {
        name: 'youtube_get_video_info',
        title: 'Get Video Info',
        description: 'Extract the current YouTube video title, channel name, and description.',
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
        inputSchema: { type: 'object', properties: {} },
        steps: [
          { action: 'pageInfo', saveAs: 'page' },
          { action: 'extractText', selector: 'h1.ytd-watch-metadata yt-formatted-string', optional: true, saveAs: 'title' },
          { action: 'extractText', selector: '#owner #channel-name a', optional: true, saveAs: 'channel' },
          { action: 'extractText', selector: '#description-inline-expander', optional: true, saveAs: 'description' },
        ],
        output: {
          page: '{{vars.page}}',
          title: '{{vars.title}}',
          channel: '{{vars.channel}}',
          description: '{{vars.description}}',
        },
      },
      {
        name: 'youtube_toggle_playback',
        title: 'Toggle Play/Pause',
        description: 'Toggle play or pause on the active YouTube video player.',
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, requiresConfirmation: false },
        inputSchema: { type: 'object', properties: {} },
        steps: [{ action: 'click', selector: 'button.ytp-play-button' }],
        output: { toggled: true },
      },
    ],
  },
  {
    specVersion: '1.0.0',
    id: 'wikipedia.org',
    name: 'Wikipedia',
    version: '1.0.0',
    description: 'Extract article headings, infobox tables, and search Wikipedia.',
    author: { name: 'WebMCP Bridge Contributors', github: '2019-02-18' },
    homepage: 'https://www.wikipedia.org',
    match: { hosts: ['*.wikipedia.org'] },
    tools: [
      {
        name: 'wiki_get_article',
        title: 'Get Article Content',
        description: 'Extract the title, lead summary, and infobox table of the current Wikipedia article.',
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
        inputSchema: { type: 'object', properties: {} },
        steps: [
          { action: 'pageInfo', saveAs: 'page' },
          { action: 'extractText', selector: '#firstHeading', saveAs: 'title' },
          { action: 'extractText', selector: '#mw-content-text .mw-parser-output > p', multiple: true, limit: 5, saveAs: 'leadParagraphs' },
          { action: 'extractTable', selector: 'table.infobox', optional: true, limit: 30, saveAs: 'infobox' },
        ],
        output: {
          page: '{{vars.page}}',
          title: '{{vars.title}}',
          leadParagraphs: '{{vars.leadParagraphs}}',
          infobox: '{{vars.infobox}}',
        },
      },
      {
        name: 'wiki_search',
        title: 'Search Wikipedia',
        description: 'Search for a topic on the current Wikipedia language edition.',
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
        inputSchema: {
          type: 'object',
          properties: { query: { type: 'string', description: 'Topic or keyword to search.' } },
          required: ['query'],
        },
        steps: [
          { action: 'fill', selector: "input[name='search']", value: '{{args.query}}' },
          { action: 'pressKey', selector: "input[name='search']", key: 'Enter' },
        ],
        output: { searching: '{{args.query}}' },
      },
    ],
  },
];
