import test from 'node:test';
import assert from 'node:assert/strict';
import { propertyTotals } from '../scripts/sync-google-metrics.mjs';

const env = {
  GOOGLE_CLIENT_ID: 'client',
  GOOGLE_CLIENT_SECRET: 'secret',
  GOOGLE_REFRESH_TOKEN: 'refresh',
  GA4_PROPERTY_ID: '379015221',
  SYNC_START_DATE: '2026-10-27',
  SYNC_END_DATE: '2026-11-25',
};
const now = Date.parse('2026-11-30T12:00:00Z');
const json = (value) => new Response(JSON.stringify(value));
function provider(
  gsc = { rows: [{ clicks: 3, impressions: 929 }], responseAggregationType: 'byProperty' },
  ga4 = {
    rowCount: 1,
    metadata: { timeZone: 'America/Los_Angeles' },
    rows: [{ metricValues: [{ value: '310' }, { value: '288' }] }],
  },
  requests = []
) {
  return async (url, options) => {
    if (url.includes('oauth2')) return json({ access_token: 'token' });
    requests.push({ url, body: JSON.parse(options.body) });
    if (url.includes('webmasters')) return json(gsc);
    if (url.includes('analyticsdata')) return json(ga4);
    assert.fail('no database writes or unexpected requests');
  };
}
test('queries equivalent full-period property totals without page dimensions or database writes', async () => {
  const requests = [];
  const data = await propertyTotals(env, provider(undefined, undefined, requests), now);
  assert.equal(data.gsc.impressions, 929);
  assert.equal(data.gsc.clicks, 3);
  assert.equal(data.ga4.sessions, 310);
  assert.equal(data.ga4.active_users_period_unique, 288);
  assert.deepEqual(requests[0].body.dimensions, []);
  assert.equal(requests[0].body.aggregationType, 'byProperty');
  assert.equal(requests[0].body.dataState, 'final');
  assert.equal(requests[1].body.dimensions, undefined);
  assert.equal(requests[1].body.dimensionFilter, undefined);
  assert.deepEqual(requests[1].body.dateRanges, [{ startDate: env.SYNC_START_DATE, endDate: env.SYNC_END_DATE }]);
  assert.equal(requests.length, 2);
});
test('empty responses remain unknown, never inferred zero', async () => {
  const data = await propertyTotals(env, provider({}, { rowCount: 0 }), now);
  assert.equal(data.gsc.clicks, null);
  assert.equal(data.ga4.sessions, null);
  assert.equal(data.ga4.active_users_period_unique, null);
});
test('rejects malformed, thresholded, sampled, or dimensioned responses', async () => {
  for (const [gsc, ga4] of [
    [{ rows: [{ clicks: 3 }] }, undefined],
    [{ rows: [{ clicks: 3, impressions: 929, keys: ['/'] }] }, undefined],
    [undefined, { metadata: { subjectToThresholding: true } }],
    [undefined, { metadata: { samplingMetadatas: [{}] } }],
    [undefined, { rowCount: 1, rows: [] }],
    [
      undefined,
      { rowCount: 1, rows: [{ dimensionValues: [{ value: '/' }], metricValues: [{ value: '1' }, { value: '2' }] }] },
    ],
    [undefined, { metadata: { timeZone: 'UTC' } }],
  ])
    await assert.rejects(propertyTotals(env, provider(gsc, ga4), now));
});
test('refuses invalid property or unfinalized dates before network', async () => {
  const noNetwork = () => assert.fail('network called');
  await assert.rejects(propertyTotals({ ...env, GA4_PROPERTY_ID: '1' }, noNetwork, now));
  await assert.rejects(propertyTotals({ ...env, SYNC_END_DATE: '2026-11-29' }, noNetwork, now));
  await assert.rejects(propertyTotals({ ...env, SYNC_START_DATE: '2026-02-30' }, noNetwork, now));
});
