import path from 'path';
import { fileURLToPath } from 'url';

import { defineConfig } from 'astro/config';
import { LEGACY_REDIRECTS } from './src/config/redirects';

import sitemap from '@astrojs/sitemap';
import robotsTxt from 'astro-robots-txt';
import tailwind from '@astrojs/tailwind';
import mdx from '@astrojs/mdx';
import partytown from '@astrojs/partytown';
import icon from 'astro-icon';
import compress from 'astro-compress';

import type { AstroIntegration } from 'astro';

import sanity from '@sanity/astro';
import sentry from '@sentry/astro';

import vercel from '@astrojs/vercel';
import { unified } from '@astrojs/markdown-remark';
import { readingTimeRemarkPlugin, responsiveTablesRehypePlugin, lazyImagesRehypePlugin } from './src/utils/frontmatter';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const webVitalsClsCompatibility = {
  name: 'ziaflow:web-vitals-cls-compatibility',
  apply: 'build' as const,
  enforce: 'pre' as const,
  transform(code: string, id: string) {
    if (
      !/\/node_modules\/web-vitals\/dist\/(?:modules\/lib\/LayoutShiftManager\.js|web-vitals(?:\.attribution)?\.js)$/.test(
        id.replace(/\\/g, '/').split('?')[0]
      )
    ) {
      return null;
    }

    // ZIA-29: web-vitals reads the last entry of its own dense CLS array.
    // Bracket indexing has the same behavior even when Array#at is unavailable.
    const sourceRead = 'this._sessionEntries.at(-1)';
    const updated = code.includes(sourceRead)
      ? code.replace(sourceRead, 'this._sessionEntries[this._sessionEntries.length - 1]')
      : code.replace(
          /(hadRecentInput\)return;[^;]*?this\.([\w$]+)\[0\],[\w$]+[ \t]*=[ \t]*)this\.\2\.at\(-1\)/,
          (_match, prefix: string, key: string) => prefix + 'this.' + key + '[this.' + key + '.length-1]'
        );

    return updated === code ? null : { code: updated, map: null };
  },
};

const hasExternalScripts = false;
const whenExternalScripts = (items: (() => AstroIntegration) | (() => AstroIntegration)[] = []) =>
  hasExternalScripts ? (Array.isArray(items) ? items.map((item) => item()) : [items()]) : [];

export default defineConfig({
  site: 'https://ziaflow.com',
  output: 'static',
  trailingSlash: 'never',
  adapter: vercel(),

  // UX: Built-in link prefetching for fast page loads
  prefetch: {
    prefetchAll: true,
    defaultStrategy: 'hover',
  },

  integrations: [
    sentry({
      org: 'ziaflow',
      project: 'astro-wind-zf-test',
      authToken: process.env.SENTRY_AUTH_TOKEN,
      sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
    }),
    tailwind({
      applyBaseStyles: false,
    }),
    sitemap({
      filter: (page) => {
        const pathname = new URL(page).pathname.replace(/\/+$/, '') || '/';
        const excludedPaths = ['/call-booked', '/thank-you', '/preview'];
        if (excludedPaths.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
          return false;
        }
        return (
          !page.includes('/admin') &&
          !page.includes('/staging') &&
          !page.includes('/category/') &&
          !page.includes('/tag/') &&
          !page.includes('/form-test') &&
          !page.includes('/customers') &&
          !page.includes('/sentry-test') &&
          !page.includes('/kairo-preview') &&
          !page.includes('/posts') &&
          !page.endsWith('/ziaflow') &&
          !page.includes('/ziaflow/')
        );
      },
      changefreq: 'weekly',
      priority: 0.7,
      lastmod: new Date(),
    }),
    robotsTxt({
      policy: [
        {
          userAgent: '*',
          allow: '/',
          disallow: ['/customers/', '/form-test', '/decapcms/', '/studio/', '/api/'],
        },
      ],
      sitemap: 'https://ziaflow.com/sitemap-index.xml',
    }),
    mdx(),
    icon({
      include: {
        tabler: ['*'],
        'flat-color-icons': [
          'template',
          'gallery',
          'approval',
          'document',
          'advertising',
          'currency-exchange',
          'voice-presentation',
          'business-contact',
          'database',
        ],
      },
    }),

    ...whenExternalScripts(() =>
      partytown({
        config: { forward: ['dataLayer.push'] },
      })
    ),

    compress({
      CSS: true,
      HTML: {
        'html-minifier-terser': {
          removeAttributeQuotes: false,
        },
      },
      Image: false,
      JavaScript: true,
      SVG: false,
      Logger: 1,
    }),

    sanity({
      projectId: '92p0tpps',
      dataset: 'production',
      useCdn: false,
    }),
  ],

  // REDIRECTS: Managing Link Equity (301s)
  redirects: LEGACY_REDIRECTS,

  image: {
    domains: ['cdn.pixabay.com', 'gmldsdtmahtgrbwwowtn.supabase.co'],
  },

  markdown: unified({
    remarkPlugins: [readingTimeRemarkPlugin],
    rehypePlugins: [responsiveTablesRehypePlugin, lazyImagesRehypePlugin],
  }),

  vite: {
    plugins: [webVitalsClsCompatibility],
    resolve: {
      alias: {
        '~': path.resolve(__dirname, './src'),
        '@': path.resolve(__dirname, './src/kairo'),
      },
    },
    optimizeDeps: {
      include: ['number-flow'],
    },
    ssr: {
      noExternal: ['@supabase/supabase-js'],
    },
  },
});

