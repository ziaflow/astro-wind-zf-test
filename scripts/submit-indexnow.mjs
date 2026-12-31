import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

/**
 * Script to submit URLs to IndexNow (Bing, Yandex, etc.)
 * Run automatically on Vercel production or explicitly from the CLI.
 */

const SITE_URL = 'https://ziaflow.com';
const DIST_DIR = 'dist';

async function submitToIndexNow() {
  if (process.argv.includes('--production-build') && process.env.VERCEL_ENV !== 'production') {
    console.log('Skipping automatic IndexNow submission outside Vercel production.');
    return;
  }

  if (fs.existsSync('.env')) dotenv.config({ path: '.env' });
  if (fs.existsSync('.env.local')) dotenv.config({ path: '.env.local', override: true });
  const apiKey = process.env.INDEXNOW_KEY;

  try {
    console.log('🚀 Starting IndexNow submission...');

    if (!apiKey) {
      console.warn('⚠️ INDEXNOW_KEY environment variable is not set. Skipping IndexNow submission.');
      return;
    }

    // 1. Find all sitemap files in dist/ or dist/client/
    const searchDirs = [DIST_DIR, path.join(DIST_DIR, 'client')].filter((d) => fs.existsSync(d));
    let allUrls = [];

    for (const dir of searchDirs) {
      const files = fs.readdirSync(dir);
      const sitemapFiles = files.filter(
        (f) => f.startsWith('sitemap-') && f.endsWith('.xml') && f !== 'sitemap-index.xml'
      );

      for (const file of sitemapFiles) {
        const filePath = path.join(dir, file);
        const content = fs.readFileSync(filePath, 'utf-8');
        const matches = content.matchAll(/<loc>(.*?)<\/loc>/g);
        for (const match of matches) {
          allUrls.push(match[1]);
        }
      }
    }

    if (allUrls.length === 0) {
      console.warn('⚠️ No URLs found in sitemaps. Skipping IndexNow submission.');
      return;
    }

    // Deduplicate URLs
    const uniqueUrls = [...new Set(allUrls)];
    console.log(`Found ${uniqueUrls.length} unique URLs to submit.`);

    // 2. Prepare payload
    const payload = {
      host: new URL(SITE_URL).host,
      key: apiKey,
      keyLocation: `${SITE_URL}/${apiKey}.txt`,
      urlList: uniqueUrls,
    };

    // 3. Submit to IndexNow API
    const response = await fetch('https://api.indexnow.org/IndexNow', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(payload),
    });

    if (response.ok) {
      console.log('✅ IndexNow submission successful!');
    } else {
      console.error(`❌ IndexNow submission failed with HTTP ${response.status}.`);
      // We don't exit with 1 here to avoid breaking the build if the IndexNow API is down
    }
  } catch {
    console.error('❌ Error during IndexNow submission.');
  }
}

submitToIndexNow();
