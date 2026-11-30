import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// Compare explicitly supplied provider totals and diagnostic warehouse figures. No network or writes.
export function reconcile(input) {
  if (!input || input.start !== '2026-10-27' || input.end !== '2026-11-25') {
    throw new Error('Expected the documented 2026-10-27 through 2026-11-25 reporting window');
  }
  if (
    input.gscProperty !== 'sc-domain:ziaflow.com' ||
    input.ga4Property !== '379015221' ||
    input.ga4Timezone !== 'America/Los_Angeles'
  ) {
    throw new Error('Unexpected property or timezone');
  }
  const metrics = [
    ['gscImpressions', 'GSC impressions', 'page and query'],
    ['gscClicks', 'GSC clicks', 'page and query'],
    ['ga4Sessions', 'GA4 sessions', 'page path'],
    ['ga4ActiveUsers', 'GA4 active users', 'page path'],
  ];
  return metrics.map(([key, label, dimensions]) => {
    const provider = input.provider?.[key];
    const diagnostic = input.warehouseDiagnostic?.[key];
    for (const value of [provider, diagnostic]) {
      if (value !== null && (!Number.isSafeInteger(value) || value < 0)) throw new Error(`Invalid or missing ${key}`);
    }
    return {
      metric: label,
      providerPropertyTotal: provider,
      warehouseDiagnostic: diagnostic,
      dimensions,
      diagnosticMinusProvider: provider === null || diagnostic === null ? null : diagnostic - provider,
      comparable: false,
    };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node scripts/reconcile-google-metrics.mjs <fixture.json>');
    console.log(JSON.stringify(reconcile(JSON.parse(await readFile(process.argv[2], 'utf8'))), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
