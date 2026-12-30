# Read-only Google property totals

The existing daily GSC page/query and GA4 page-path rows are diagnostic data, not property-level totals. Do not sum GA4 page rows for sessions or users, or sum daily active users to obtain period-unique users. GSC page/query totals may omit anonymized queries. The metadata-only GSC snapshot heartbeat is not a property totals report. This change leaves existing snapshots, receipts, diagnostic imports, and schedules untouched; it exposes a separate provider report in the existing collector, without writing to Supabase.

After obtaining authorized read-only Google credentials, use a secure shell with the existing `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REFRESH_TOKEN` environment variables already set. Do not print or commit them. Run:

```sh
GA4_PROPERTY_ID=379015221 SYNC_START_DATE=2026-10-27 SYNC_END_DATE=2026-11-25 node scripts/sync-google-metrics.mjs --property-totals
```

Compare the output to finalized GSC web property-level results for `sc-domain:ziaflow.com` and the unfiltered GA4 property 379015221 report for the identical inclusive dates. Confirm GA4 metadata reports `America/Los_Angeles`; a null timezone requires independent confirmation. Record provider totals, date, filters, timezone, sampling/thresholding, and differences separately from diagnostic warehouse aggregates. If provider responses contain no row, null means unavailable, not zero. A provider report with thresholding, sampling, incompatible timezone, or malformed data fails instead of reporting totals. GSC and GA4 use different definitions and should not be compared to each other as equivalent measures.

The 929 impressions, 3 clicks, 310 sessions and 288 active users in the fixture are previously supplied figures, not results independently verified by this command. Live credentials and actual reconciliation remain release gates. If a durable report is later needed, first resolve the snapshot key collision with the existing metadata heartbeat and the receipt/legacy-exporter gates in PR #83; do not overwrite existing snapshots. This report has no scheduler and makes no production writes.
