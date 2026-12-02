import { defineConfig } from 'wxt';

export default defineConfig({
  manifest: {
    name: 'WebMCP Pilot',
    description:
      'Turn any website into WebMCP AI tools: one-click extraction, recipe generation, and scheduled monitors with local AI.',
    version: '1.0.0',
    permissions: ['sidePanel', 'activeTab', 'scripting', 'storage', 'alarms', 'notifications'],
    host_permissions: ['<all_urls>'],
    side_panel: {
      default_path: 'sidepanel.html',
    },
    action: {
      default_title: 'WebMCP Pilot',
      default_icon: {
        '16': 'icons/icon-16.png',
        '32': 'icons/icon-32.png',
        '48': 'icons/icon-48.png',
        '128': 'icons/icon-128.png',
      },
    },
    icons: {
      '16': 'icons/icon-16.png',
      '32': 'icons/icon-32.png',
      '48': 'icons/icon-48.png',
      '128': 'icons/icon-128.png',
    },
  },
});
