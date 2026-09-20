// @ts-check
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import tina from '@tinacms/astro/integration';

export default defineConfig({
  site: process.env.SITE_URL || 'https://bambupedia.phamthanh.me',
  // Hybrid: content pages prerender static, /api/tina/* runs on-demand so the
  // self-hosted CMS backend (GraphQL + auth) is served from the same origin.
  output: 'static',
  adapter: node({ mode: 'standalone' }),
  integrations: [tina()],
});
