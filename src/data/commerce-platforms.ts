export const commercePlatforms = {
  shopify: {
    name: 'Shopify',
    title: 'Shopify Development in Phoenix | ZiaFlow',
    description:
      'Build a Shopify storefront, move an existing catalog, or improve your theme. ZiaFlow plans and tests the work with your team in Phoenix, Arizona.',
    headline: 'A better store starts with',
    accent: 'the right build.',
    intro:
      'From a new Shopify storefront to a platform move or targeted theme improvements, ZiaFlow helps shape the pages, catalog, and shopping experience around your business.',
    work: [
      [
        'Store builds',
        'Bring your brand into a Shopify storefront with product and collection pages, navigation, and a clear path from browsing to purchase.',
      ],
      [
        'Platform migrations',
        'Plan your move around your product catalog and content. Map existing URLs and redirects, confirm which records can move, and test products, discounts, and orders before cutover.',
      ],
      [
        'Theme improvements',
        'Refine an existing theme’s layouts, product presentation, navigation, and mobile usability without rebuilding the entire store.',
      ],
    ],
    fit: 'Start here if you need a storefront your team can manage or a focused improvement to the one you have.',
    tradeoff:
      'If the project depends on advanced checkout customization or complex wholesale terms, compare requirements with Shopify Plus before choosing a plan.',
    sourceLabel: 'Shopify theme documentation',
    source: 'https://shopify.dev/docs/storefronts/themes',
    cta: 'Discuss your Shopify project',
    related: 'shopify-plus',
  },
  'shopify-plus': {
    name: 'Shopify Plus',
    title: 'Shopify Plus Development & Integrations | ZiaFlow',
    description:
      'Plan a Shopify Plus replatform, wholesale workflow, or commerce integration with clear requirements, test scenarios, and a cutover plan.',
    headline: 'Shopify Plus for',
    accent: 'complex commerce.',
    intro:
      'When wholesale rules, fulfillment systems, and checkout requirements all affect the same order, start by deciding what the platform should own and what belongs in your other systems.',
    work: [
      [
        'Replatforming plan',
        'Document markets, catalog structure, apps, fulfillment ownership, and URL changes. Agree on what moves, who signs off, and what would trigger a rollback.',
      ],
      [
        'Wholesale and checkout',
        'Map buyer accounts, pricing, payment terms, and checkout changes to Shopify’s current plan capabilities. Write acceptance scenarios for each buyer journey.',
      ],
      [
        'Systems integration',
        'Agree which system owns each product, inventory, and order field. Test representative orders, refunds, and failed syncs before launch.',
      ],
    ],
    fit: 'Consider Plus when a confirmed platform requirement or operational complexity justifies the investment.',
    tradeoff:
      'Shopify has B2B features on several plans. If a standard plan meets the requirements, start there instead of paying for Plus by default.',
    sourceLabel: 'Shopify B2B features by plan',
    source: 'https://help.shopify.com/en/manual/b2b/getting-started/plan-features',
    cta: 'Discuss your Shopify Plus project',
    related: 'shopify',
  },
  wix: {
    name: 'Wix Studio',
    title: 'Wix Studio Website Design & Development in Phoenix | ZiaFlow',
    description:
      'Build or redesign a Wix Studio website with reusable sections, responsive layouts, and a team handoff. Add Wix Stores where it fits.',
    headline: 'Wix Studio sites',
    accent: 'your team can manage.',
    intro:
      'Build a new site or improve the Wix site you already have. Set up pages your team can edit without reworking the design every time you change the content.',
    work: [
      [
        'Design and rebuild',
        'Create reusable sections for services, landing pages, and company information. Define what editors can change and verify the layouts on smaller screens.',
      ],
      [
        'Wix Stores setup',
        'Configure collections and product pages for an appropriate catalog. Check shipping, payments, and the order workflow against what your team needs.',
      ],
      [
        'Cleanup or migration',
        'Inventory pages, forms, and third-party apps. Decide what can stay in Wix Studio and what needs a different platform before committing to a rebuild.',
      ],
    ],
    fit: 'A good fit when your team wants an editor it can use and prefers to keep hosting and site management together.',
    tradeoff:
      'If you need portable hosting, custom infrastructure, or a complex commerce integration, compare other platforms first.',
    sourceLabel: 'Wix Stores setup guide',
    source: 'https://support.wix.com/en/article/wix-stores-adding-wix-stores',
    cta: 'Discuss your Wix Studio project',
    related: 'webflow',
  },
  webflow: {
    name: 'Webflow',
    title: 'Webflow Website Development & CMS in Phoenix | ZiaFlow',
    description:
      'Build a Webflow marketing site with reusable design components and a CMS your team can manage, or plan a careful migration to another platform.',
    headline: 'Webflow websites',
    accent: 'built around your content.',
    intro:
      'For a site that needs a strong visual identity and a reliable publishing workflow, start with the content your team will maintain after launch.',
    work: [
      [
        'Design and development',
        'Build reusable components, responsive pages, and a clear structure for service pages, stories, and campaigns.',
      ],
      [
        'CMS and editor handoff',
        'Define collections, templates, and editing rules. Show your team how to add and update content without breaking layouts.',
      ],
      [
        'Migration and commerce fit',
        'Map CMS fields and redirects before moving to or from Webflow. If you need a store, verify catalog, payments, and checkout needs or keep commerce on a dedicated platform.',
      ],
    ],
    fit: 'A good fit for a design-led marketing site or resource library where the team publishes regularly.',
    tradeoff:
      'If complex commerce is the main job, evaluate a dedicated store platform rather than forcing it into the marketing site.',
    sourceLabel: 'Webflow Ecommerce documentation',
    source: 'https://help.webflow.com/hc/en-us/articles/33961345384339-Webflow-Ecommerce-overview',
    cta: 'Discuss your Webflow project',
    related: 'wix',
  },
  wordpress: {
    name: 'WordPress',
    title: 'WordPress & WooCommerce Development in Phoenix | ZiaFlow',
    description:
      'Build, rebuild, or migrate a WordPress site with an editorial workflow, sensible plugin choices, and WooCommerce where a store is needed.',
    headline: 'WordPress development',
    accent: 'with a plan for upkeep.',
    intro:
      'A content-led website should be easy to update and clear to maintain. We help you decide what belongs in the theme, what needs a plugin, and who owns the work after launch.',
    work: [
      [
        'Content-led websites',
        'Set up WordPress pages, post types, and reusable blocks around how your team publishes. Document roles and editing boundaries.',
      ],
      [
        'WooCommerce stores',
        'Configure products, payments, and shipping for the agreed scope. Verify the order path and confirm which extensions you will need to maintain.',
      ],
      [
        'Rebuilds and migrations',
        'Inventory existing content, plugins, and URLs. Map redirects, stage the changes, and verify forms and key pages before cutover.',
      ],
    ],
    fit: 'A good fit for a substantial content library or a store that needs control over themes and extensions.',
    tradeoff:
      'If you want to avoid maintaining hosting, plugins, and updates, compare a hosted platform before committing.',
    sourceLabel: 'WooCommerce documentation',
    source: 'https://woocommerce.com/documentation/woocommerce/',
    cta: 'Discuss your WordPress project',
    related: 'wix',
  },
} as const;

export type CommercePlatformSlug = keyof typeof commercePlatforms;
export const commercePlatformSlugs = Object.keys(commercePlatforms) as CommercePlatformSlug[];
