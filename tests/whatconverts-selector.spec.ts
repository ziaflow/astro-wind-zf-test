import { expect, test } from '@playwright/test';

// Pass the selector under review via WHATCONVERTS_FORM_SELECTOR.
const selector = process.env.WHATCONVERTS_FORM_SELECTOR ?? '#ziaflow-sales-form';

for (const route of ['/contact', '/pricing', '/services']) {
  test(`the WhatConverts selector matches exactly the sales form on ${route}`, async ({ page, request }) => {
    const response = await request.get(route);
    expect(response.status()).toBe(200);

    const match = await page.evaluate(
      ({ html, selector }) => {
        // Template contents stay inert. No page scripts, assets, or trackers load.
        const template = document.createElement('template');
        template.innerHTML = html;
        const matches = template.content.querySelectorAll(selector);

        return {
          count: matches.length,
          targetsSalesForm: matches[0]?.matches('form[data-sales-form]') ?? false,
        };
      },
      { html: await response.text(), selector }
    );

    expect(match, `WhatConverts selector: ${JSON.stringify(selector)}`).toEqual({
      count: 1,
      targetsSalesForm: true,
    });
  });
}
