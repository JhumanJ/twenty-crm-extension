import { defineConfig } from 'wxt';

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ['@wxt-dev/module-vue'],
  manifest: ({ browser }) => ({
    name: 'Twenty CRM - LinkedIn Capture',
    description: 'Capture LinkedIn profiles and companies to your Twenty CRM',
    version: '1.2.0',
    permissions: ['storage', 'activeTab'],
    host_permissions: ['*://*.linkedin.com/*', '*://*/*'],
    icons: {
      16: '/icon/16.png',
      32: '/icon/32.png',
      48: '/icon/48.png',
      96: '/icon/96.png',
      128: '/icon/128.png',
    },
    ...(browser === 'firefox' && {
      browser_specific_settings: {
        gecko: {
          // Firefox needs a fixed add-on ID for storage.sync (used for the
          // Twenty URL) and for signing on addons.mozilla.org
          id: 'twenty-crm-linkedin@extension',
          strict_min_version: '115.0',
          // Required by addons.mozilla.org for new submissions. Profile data
          // scraped from LinkedIn is sent to the user's own Twenty workspace.
          data_collection_permissions: {
            required: ['personallyIdentifyingInfo', 'websiteContent'],
          },
        },
      },
    }),
  }),
});
