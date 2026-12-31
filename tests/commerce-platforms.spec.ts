import { expect, test } from '@playwright/test';

const slugs = ['shopify', 'shopify-plus', 'wix', 'webflow', 'wordpress'];

test('Kairo platform pages are discoverable and usable on desktop and mobile', async ({ page }) => {
  const titles = new Set<string>();
  const descriptions = new Set<string>();

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/services/ecommerce');
  for (const slug of slugs) {
    await expect(
      page.locator('main [aria-labelledby="platform-links-heading"] a[href="/services/' + slug + '"]')
    ).toBeVisible();
  }

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const slug of slugs) {
      const path = '/services/' + slug;
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      await expect(page.locator('main h1')).toHaveCount(1);
      await expect(page.locator('main h1')).toBeVisible();
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://ziaflow.com' + path);
      const title = await page.title();
      const description = await page.locator('meta[name="description"]').getAttribute('content');
      expect(title).toContain('ZiaFlow');
      expect(description?.length).toBeGreaterThan(65);
      expect(
        await page
          .locator('meta[name="robots"]')
          .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('content')).join(' '))
      ).not.toContain('noindex');
      if (width === 1280) {
        titles.add(title);
        descriptions.add(description ?? '');
      }
      const cta = page.locator('main a[href="/contact"]');
      await expect(cta).toHaveCount(1);
      await expect(cta).toBeVisible();
      expect((await cta.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
  }
  expect(titles.size).toBe(5);
  expect(descriptions.size).toBe(5);
  await page.locator('main a[href="/contact"]').click();
  await expect(page).toHaveURL(/\/contact\/?$/);
});
