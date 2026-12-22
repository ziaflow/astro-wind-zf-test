import { expect, test } from '@playwright/test';

// Local/Preview suppress GTM. This guards against first-party reintroduction only.
const vendor = /whatconverts|ksrndkehqnwntyxlhgto\.com|iconnode\.com|\/182617\.js|\$wc_leads/i;

for (const path of ['/contact', '/pricing', '/services', '/audit', '/booking', '/']) {
  for (const javaScriptEnabled of [true, false]) {
    test.describe(`${path} JS=${javaScriptEnabled}`, () => {
      test.use({ javaScriptEnabled, serviceWorkers: 'block' });
      test('keeps intake independent of WhatConverts', async ({ page, baseURL }) => {
        const requests: string[] = [];
        const posts: string[] = [];
        const origin = new URL(baseURL!).origin;
        await page.route('**/*', async (route) => {
          const request = route.request();
          const url = new URL(request.url());
          if (vendor.test(url.href)) requests.push(url.href);
          if (url.origin !== origin) return route.abort();
          if (url.pathname === '/api/contact' && request.method() === 'POST') {
            posts.push(request.postData() ?? '');
            return route.fulfill({ json: { submission_id: 'fixture', duplicate: false, is_test: true } });
          }
          if (request.method() !== 'GET' || url.pathname.startsWith('/api/')) return route.abort();
          return route.continue();
        });

        const response = await page.goto(path);
        expect(response?.ok()).toBe(true);
        expect(await page.content()).not.toMatch(vendor);
        if (path === '/booking') {
          await expect(page.locator('[data-booking-fallback]')).toHaveAttribute(
            'href',
            'https://calendly.com/jeremy-sanchez-ziaflow'
          );
        }
        if (['/contact', '/pricing', '/services'].includes(path)) {
          const form = page.locator('form[data-sales-form]');
          await expect(form).toHaveAttribute('method', /post/i);
          await expect(form).toHaveAttribute('action', '/api/contact');
          await form.locator('[name=name]').fill('Synthetic QA');
          await form.locator('[name=email]').fill('qa@example.com');
          await form.locator('[name=company]').fill('Example');
          await form.locator('[type=submit]').click();
          await expect.poll(() => posts.length).toBe(1);
          if (javaScriptEnabled) {
            expect(JSON.parse(posts[0]).email).toBe('qa@example.com');
            await expect(form.locator('[data-sales-status]')).not.toBeEmpty();
          } else {
            expect(new URLSearchParams(posts[0]).get('email')).toBe('qa@example.com');
          }
        }
        expect(requests).toEqual([]);
        expect(await page.content()).not.toMatch(vendor);
      });
    });
  }
}
