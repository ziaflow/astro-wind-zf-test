# ZiaFlow Architecture & Execution Plan

> [November 7 status at 1955646](docs/implementation-status-2026-11-07.md) records the earlier release. Treat the milestone checklists, schedules and metrics below as historical evidence.

**Production branch** — `main`. The former `feature/kairo-redesign` branch and its Preview are historical.

### December 22, 2026 · [ZIA-7](https://linear.app/ziaflow/issue/ZIA-7) production sample

The [production site](https://ziaflow.com) served [148a22d](https://github.com/ziaflow/astro-wind-zf-test/commit/148a22d6c2a808d9bc6bdf9bbdec54d4bcc3c0e7) at the time of testing. The [main workflow](https://github.com/ziaflow/astro-wind-zf-test/actions/runs/51058371019) passed. Recheck the production alias before repeating acceptance.

- Chromium at 390 × 844 with reduced motion found one matching canonical and no horizontal overflow on the homepage, contact page, web development service, article below and booking page. The fourth Tab reached the homepage menu. Enter opened it and Escape closed it with focus on the toggle.
- `www.ziaflow.com/contact` returned 308 to [the apex contact page](https://ziaflow.com/contact). `/services/astro` returned 301 to [web development](https://ziaflow.com/services/web-development). Each destination returned 200 in one hop.
- The contact form retained native POST to `/api/contact`. [Booking](https://ziaflow.com/booking) retained the Calendly fallback. External requests and submissions were blocked. Keep acceptance open for a persisted inquiry matched to downstream delivery and a confirmed booking matched to its conversion record.

These checks cover a sample. They do not establish full URL parity or accessibility conformance.

**Historical feature Preview** — [https://astro-wind-zf-test-git-feature-5cfddc-jeremys224-4312s-projects.vercel.app](https://astro-wind-zf-test-git-feature-5cfddc-jeremys224-4312s-projects.vercel.app)

---

## 1. Executive Summary & Core Positioning

ZiaFlow engineers high-performance websites and verified lead follow-up systems for Arizona service businesses.

### Primary Value Proposition

- **Headline:** Websites and lead follow-up for Arizona service businesses
- **Core Offer:** The **Lead Capture & Follow-Up Sprint**
- **Promise:** _Give every accepted inquiry an owner and a next step._
- **Scope Contract:**
  1. Capture up to three agreed inquiry sources (e.g., website contact form, Google Local Service Ads, phone routing).
  2. Record atomic, deduplicated lead receipts in a secured database ledger (`lead_submissions` & `leads`).
  3. Dispatch instantaneous staff notifications (SMS/Email) with designated ownership and triage instructions.
  4. Provide a tested, documented operator runbook for inquiry handling, exception triage, and failover recovery.

---

## 2. Completed Milestones & Current Status

### A. Kairo Design System & UI Modernization

- [x] **Dark Obsidian & Garnet Aesthetic:** Adopted charcoal `#101010` / `#1a1a1a`, crimson/garnet `#A22A36` signal accent, and turquoise `#3F9B93` operational touches.
- [x] **Typography & Token Scale:** Ported `@theme` tokens and font scales (`hero`, `display`, `title`, `subtitle`, `lead`, `label`) with `@layer` protection.
- [x] **Navigation & Header:** Modernized sticky navigation with direct phone CTA `(602) 834-4239` and a mobile drawer. The current [booking page](src/components/common/BookingFrame.astro) uses Calendly.
- [x] **Ask AI Float Pill:** Relocated from blocking screen center to unobtrusive bottom-right (`bottom: 18px; right: 18px`) with persistent `×` dismissal.
- [x] **Interactive Growth Tools:** Ported 5 self-assessment & planning tools:
  - `/growth-tools/lead-follow-up-assessment`
  - `/growth-tools/website-project-estimator`
  - `/growth-tools/software-stack-assessment`
  - `/growth-tools/local-visibility-check`
  - `/growth-tools/website-conversion-checklist`
- [x] **Arizona Sunset & Desert Footer (`src/components/widgets/Footer.astro`):**
  - Integrated custom SVG backdrop featuring setting sun (`#fff0e6` to `#a22a36`), layered mountain silhouettes (`#7c1e29`, `#a22a36`), turquoise saguaro cacti (`#3f9b93`), and stippled grain texture.
  - Fully accessible, selectable HTML content: brand address, phone, email, and CTA.
  - 4 navigation columns: **Services**, **Blog** (recent articles), **Company** (Home, About, Contact), and **Connect** (LinkedIn, Instagram, Facebook, Google, Yelp, RSS with visible text labels).
  - Clean legal bar with dynamic copyright year and Arizona signature.
  - Connected across all layouts via `src/kairo/components/shared/layout/footer.astro`.

### B. Supabase Assets & Database Telemetry

- [x] **Storage Integration (`src/lib/supabase-assets.ts`):**
  - Connected to active Supabase storage bucket `web-img`.
  - Configured asset mappings: `ZiaFlow_Logo_solo.png`, `ziaflow_com_updated.png`, `Google_Partner.png`, `microsoft_partner.png`, `tiktok_partner.jpg`.
  - Added signed URL generation helper `getSupabaseAssetUrl` with 1-year duration.
  - Updated `src/components/seo/LocalBusinessSchema.astro` to source the live brand logo from Supabase storage.
- [x] **Intake & Receipt Persistence (`src/pages/api/contact.ts` & `src/lib/contact-intake.ts`):**
  - Deduplicated receipt ledger in `lead_submissions` with idempotency keys.
  - RPC intake exists in `contact-intake.ts`; `/api/contact` uses separate receipt and lead writes. Atomicity across both paths is not established.
  - Server-controlled test isolation (`is_test = true`).
  - Gated telemetry: Microsoft Clarity, GA4, and Customer.io restricted strictly to production hosts (`(www.)?ziaflow.com`).

### C. Claim Discipline & Copy Alignment

- [x] **Defensible Sales Claims:** Eliminated unverified promises ("turn every inquiry into a booked job", "guaranteed leads", sub-60s SLA guarantees, rigid 48-hr video turnaround promises).
- [x] **Service Pages Grounded:**
  - `/services/automation`: Bounded Sprint scope, operator responsibilities, explicit exclusions.
  - `/services/seo`: Focused on Search Console query targeting, crawlability, and 28-day reporting cycles (no AI Overview schema myths).
  - `/services/web-development`: Focused on speed, mobile task completion, and clean code ownership.
  - `/services/cro`, `/services/ppc`, `/services/local-service-ads`: Aligned with verified inquiry generation rather than speculative booking claims.

### D. Historical Verification & CI/CD Health

These recorded passes were not rerun for the current production SHA; see the status reference above.

- [x] **Unit & Integration Tests:** 42 / 42 passing (`tests/growth-tools.test.mjs`, `tests/growth-welcome.test.mjs`, `tests/telemetry-freshness.test.mjs`, `tests/contact-capture.test.mjs`, `tests/clarity-sync.test.mjs`, `tests/redirects-and-404.test.mjs`).
- [x] **Type Checking:** 0 errors (`npx tsc --noEmit` and `astro check`).
- [x] **ESLint:** Clean pass across all files (`npm run check:eslint`).
- [x] **Prettier Code Style:** Clean pass across all repository files (`npm run check:prettier`).
- [x] **Static & SSR Build:** Astro build succeeds cleanly (`npm run build`), link check verifies 0 broken internal links.

### E. 404 Elimination & Link Equity Preservation

- [x] **Permanent 301 Redirects:** Astro and middleware share the [legacy redirect map](src/config/redirects.ts). The list below includes historical examples.
  - Growth Tools: `/lead-follow-up-assessment`, `/software-stack-assessment`, `/website-conversion-checklist` -> `/growth-tools/:slug`.
  - The December 22 sample confirmed a single 301 from `/posts/web-development-in-2026-a-practical-guide-to-building-faster-safer-conversion-ready-websites` to the [canonical guide](https://ziaflow.com/web-development-in-2026-a-practical-guide-to-building-fast-secure-conversion-ready-websites), which returned 200.
  - Check individual blog aliases against the map. Some redirect to service pages.
  - Legacy sub-service URLs: `/services/astro`, `/services/react`, `/services/wix` -> `/services/web-development`; `/services/shopify` -> `/services/ecommerce`.
  - Empty category archives: `/category/strategy`, `/category/tutorial` -> `/blog`.
  - Legacy case study: `/case-studies/scottsdale-dental-patient-intake-automation` -> `/case-studies`.
- [x] **High-Value 404 Recovery:** Redesigned `src/pages/404.astro` with direct recovery cards for Services, Growth Tools, Playbooks/Blog, and Free 48-Hr Audit.
- [x] **Regression Prevention:** Created `tests/redirects-and-404.test.mjs` ensuring zero redirect chains, zero self-referential loops, and active destination verification.

---

## 3. Analytics, Conversion & Traffic Audit

### Grounded Baseline Findings (90-Day GSC & GA4)

1. **GSC Organic Clicks Reality:**
   - Total GSC clicks across 90 days: **19 clicks** (July 29–31: 0; August: 5; September: 11; October 1–28: 3).
   - Clicks occurred on exactly **13 days**; the other **79 days** recorded zero clicks.
   - **Conclusion:** Organic traffic is low-volume. The data does not support either a catastrophic organic collapse or a roaring growth trend. It establishes an early-stage baseline requiring disciplined, deliberate execution.

2. **Lead Tracking Anomaly (P0 Priority):**
   - GA4 reported **55 `generate_lead` events** and **54 `ads_conversion_Contact_Us_1` events** across **53 unique users**.
   - Contact page rows demonstrate a direct 2:1 ratio:
     - `Contact ZiaFlow - Digital Transformation Experts in Phoenix` (47 views -> 94 key events).
     - Second contact page variant (7 views -> 14 key events).
   - **Diagnosis:** Every single contact page view triggered both `generate_lead` and `ads_conversion_Contact_Us_1` simultaneously on page load (via GTM page view trigger or GA4 UI auto-event). These 109 key events do not represent 109 qualified inquiries.
   - **Remediation:** Application forms (`sales-form.ts`, `lead-form.ts`) only emit analytics events upon confirmed HTTP 200 backend acceptance with unique `submission_id`. GTM / GA4 triggers must be audited to decouple page loads from conversion events.

3. **Production vs. QA / Dev Traffic Isolation (P0 Priority):**
   - GA4 recorded explicit `internal-qa / verification` sessions (3 sessions, 9 key events) in production reporting.
   - **Implemented Fix:** `src/components/common/Analytics.astro` now explicitly inspects `utm_source=internal-qa`, `utm_medium=verification`, `internal_qa=1`, or `localStorage.zf_internal_user` and terminates analytics initialization (`window.__zfIsProdHost = false`), preventing test runs from contaminating GA4 or Clarity.
   - `src/pages/api/contact.ts` and `src/lib/contact-intake.ts` automatically flag submissions with QA UTM tags, non-production environments, or test domains (`@example.com`, `.test`) as `is_test = true`.

4. **Traffic Spikes & Bot Classification (P1 Priority):**
   - October 24 GA4 anomaly (122 users, 131 views, 415 events) represents concentrated non-commercial traffic.
   - Clarity excluded 136 bot sessions in the last 7 days.
   - Direct attribution and datacenter geolocation (AWS Boardman, GCP Council Bluffs, Singapore) are operational clues, not definitive proofs. Server request logs and user agents must be cross-referenced before excluding traffic cohorts.

---

## 4. Prioritized Execution Roadmap & Task Ledger

| Priority |                                                            Issue / PR                                                            | Focus Area                            | Action Item                                                                                                                                    | Target Deadline | Completion Criterion                                                                                      |              Status               |
| :------: | :------------------------------------------------------------------------------------------------------------------------------: | :------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------- | :-------------: | :-------------------------------------------------------------------------------------------------------- | :-------------------------------: |
|  **P0**  |                                  [#56](https://github.com/ziaflow/astro-wind-zf-test/issues/56)                                  | **Lead Event Triggers**               | Audit GTM (`GTM-5Q2JZPVG`) container tags & GA4 Custom Events to remove page-load triggers for `generate_lead` & `ads_conversion_Contact_Us_1` |   Nov 7, 2026   | Page visit/reload produces 0 conversion events; only verified form submission generates 1 event           |            In Progress            |
|  **P0**  | [#57](https://github.com/ziaflow/astro-wind-zf-test/issues/57) / [PR #53](https://github.com/ziaflow/astro-wind-zf-test/pull/53) | **QA Traffic Isolation**              | Respect QA exclusions when tracking saved website inquiries and gate client analytics scripts                                                  |   Nov 7, 2026   | Internal QA visits (`utm_source=internal-qa`) produce 0 GA4/Clarity events; intake records `is_test=true` |         Draft / unmerged          |
|  **P1**  |                                 [PR #49](https://github.com/ziaflow/astro-wind-zf-test/pull/49)                                  | **404 Elimination**                   | Map 33 legacy endpoints and variants to permanent 301 redirects and enhance recovery UI                                                        |   Nov 4, 2026   | Zero unmapped legacy URLs in GSC; build link check passes 100%                                            |           **Merged** ✅           |
|  **P1**  |                                  [#58](https://github.com/ziaflow/astro-wind-zf-test/issues/58)                                  | **GA4 & GSC Reconciliation**          | Align date windows, hostnames, and property streams between GSC (19 clicks) and GA4 (51 google/organic sessions)                               |  Nov 14, 2026   | Documented reconciliation accounting for attribution models and measurement delays                        |             Scheduled             |
|  **P1**  |                                  [#59](https://github.com/ziaflow/astro-wind-zf-test/issues/59)                                  | **Traffic Anomaly Audit**             | Cross-reference Oct 14 and Oct 24 GA4 spikes against Clarity bot logs and edge access logs                                                     |  Nov 14, 2026   | Verified attribution classifying anomalous traffic                                                        |             Scheduled             |
|  **P2**  | [#60](https://github.com/ziaflow/astro-wind-zf-test/issues/60) / [PR #54](https://github.com/ziaflow/astro-wind-zf-test/pull/54) | **Arizona Services & Hubs Expansion** | PR #54 merged; verify deployed hubs, indexing and inquiry behavior                                                                             |  Nov 21, 2026   | Specific Phoenix client workflows, deliverables, case proof, and internal linking deployed                | Merged; live verification pending |

---

## 5. Verification Standards

| Priority | Focus Area                   | Action Item                                                                                                                                        | Completion Criterion                                                                                      |                 Status                 |
| :------: | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | :------------------------------------: |
|  **P0**  | **Lead Event Triggers**      | Audit GTM (`GTM-5Q2JZPVG`) container tags and GA4 Custom Events to remove page-load triggers for `generate_lead` and `ads_conversion_Contact_Us_1` | Page visit or reload produces 0 conversion events; only verified form submission generates 1 event        |              In Progress               |
|  **P0**  | **QA Traffic Isolation**     | Gate client-side analytics scripts and server intake against internal QA parameters                                                                | Internal QA visits (`utm_source=internal-qa`) produce 0 GA4/Clarity events; intake records `is_test=true` |   **Partial; verification pending**    |
|  **P1**  | **404 Elimination**          | Map 33 legacy endpoints and variants to permanent 301 redirects and enhance recovery UI                                                            | Zero unmapped legacy URLs in GSC; build link check passes 100%                                            |   **Partial; verification pending**    |
|  **P1**  | **GA4 & GSC Reconciliation** | Align date windows, hostnames, and property streams between GSC (19 clicks) and GA4 (51 google/organic sessions)                                   | Documented reconciliation accounting for attribution models and measurement delays                        |               Scheduled                |
|  **P1**  | **Traffic Anomaly Audit**    | Cross-reference Oct 14 and Oct 24 GA4 spikes against Clarity bot logs and edge access logs                                                         | Verified attribution classifying anomalous traffic                                                        |               Scheduled                |
|  **P2**  | **Commercial SEO Sprint**    | Optimize `/services/automation` for high-intent local queries (`marketing automation phoenix`: 52 impr, pos 12.2)                                  | Specific Phoenix client workflows, deliverables, case proof, and internal linking deployed                | Merged via PR #48; outcomes unverified |

---

## 5. Verification Standards

1. **No Silent Failures:** Any API failure, database rejection, or misconfigured environment variable must return an accurate HTTP status (`502 Bad Gateway` or `503 Service Unavailable`) rather than misleading 200 OK responses.
2. **Deterministic Attribution:** Inquiries must preserve UTM parameters (`utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`) and source page URL.
3. **Environment Hygiene:** Development and preview environments must never contaminate production metrics in Clarity, Google Analytics 4, or Customer.io.
4. **Evidence Before Assertions:** All analytics interpretations must cite exact date bounds, matched scopes, and verifiable request-level evidence before diagnosing traffic health.

## 6. Sanity Content Lake & Strategic Keyword Knowledge Base

### A. Historical Sanity CMS Content Lake Inventory (Project `92p0tpps`, Dataset `production`)

The historical snapshot reported 16 drafts and zero published articles. The table lists eight examples. Recheck the dataset and live URLs before scheduling publication or changing a slug.

| Sanity Draft Document ID / Slug                                                         | Title                                                                                  | GSC / Bing Target Alignment                                                                                                                | Publication Priority    |
| :-------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------- | :---------------------- |
| `marketing-automation-for-phoenix-smbs-connecting-leads-crm-and-client-intake`          | Marketing Automation for Phoenix SMBs: Connecting Leads, CRM, and Client Intake        | Directly targets `crm automation for local marketing agencies phoenix` (Rank 4.1) & `marketing automation phoenix` (133 imp, Pos 11.4)     | **P0 (Immediate Win)**  |
| `intelligent-website-assistants-how-ai-decreases-bounce-rate-retains-context`           | Intelligent Website Assistants: How AI Decreases Bounce Rate & Retains Context         | Directly targets `help me use ai to reduce my bounce rates` (153 imp, Rank 4.5) & `ways to reduce bounce rates with ai` (82 imp, Rank 5.7) | **P0 (Immediate Win)**  |
| `google-lsa-electricians-phoenix-arizona`                                               | Google Local Service Ads for Electricians: The Phoenix Blueprint for Verified Leads    | Matches `google lsa cost trends 2025/2026` & contractor LSA automation inquiries                                                           | **P0 (Immediate Win)**  |
| `phoenix-ai-web-engineering-building-custom-high-performance-web-apps-for-arizona-smbs` | Phoenix AI Web Engineering: Building Custom High-Performance Web Apps for Arizona SMBs | Matches conversational query: _"i run a small business in phoenix and need a website built with ai"_ (Rank 2.4!)                           | **P1 (High Authority)** |
| `microsoft-ads-complete-guide-2026`                                                     | Microsoft Ads in 2026: The Complete Guide to Advertising Beyond Google                 | Matches Bing #1 traffic driver (5 clicks, 92 impressions on Bing)                                                                          | **P1 (Bing Dominance)** |
| `phoenix-conversion-rate-optimization-finding-and-fixing-website-conversion-friction`   | Phoenix Conversion Rate Optimization: Finding and Fixing Website Conversion Friction   | Targets local CRO queries (`top phoenix cro agencies`, `conversion rate optimization phoenix`)                                             | **P1**                  |
| `custom-web-applications-for-arizona-smbs-when-ai-features-make-sense`                  | Custom Web Applications for Arizona SMBs: When AI Features Make Sense                  | Targets Arizona software & web engineering commercial searches                                                                             | **P2**                  |
| `microsoft-clarity-seo-ux-ui`                                                           | Microsoft Clarity: What It Is and Why It Matters for SEO, UX, and UI                   | Targets technical UX/SEO diagnostics                                                                                                       | **P2**                  |

---

### B. High-Yield Commercial Keyword & Topic Cluster Matrix

Based on live telemetry from GSC Wizard (162 queries, 60 on Page 1) and Bing Webmaster, the following four clusters represent ZiaFlow's primary ranking targets:

```
┌────────────────────────────────────────────────────────────────────────┐
│ Cluster 1: Phoenix CRM & Agency Lead Automation (Commercial Pillar)    │
│ Primary Keywords:                                                      │
│ - "crm automation for local marketing agencies phoenix" (Pos 4.1, 16) │
│ - "crm automation for local phoenix marketing agencies" (Pos 6.3, 33) │
│ - "crm automation for marketing agencies phoenix" (Pos 10.0, 30)       │
│ - "marketing automation phoenix" (Pos 11.4, 133 impressions)           │
│ - "arizona marketing and automation solutions" (Pos 10.5, 46 imp)      │
│ Target Landing Page: /services/automation                              │
│ Connected Blog: /posts/marketing-automation-for-phoenix-smbs-...       │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
┌───────────────────────────────────┴────────────────────────────────────┐
│ Cluster 2: AI-Driven CRO & Bounce Rate Reduction (Traffic Magnet)      │
│ Primary Keywords:                                                      │
│ - "help me use ai to reduce my bounce rates" (Pos 4.5, 153 imp)        │
│ - "ways to reduce bounce rates with ai" (Pos 5.7, 82 imp)              │
│ - "does adding a chatbot reduce website bounce rate?" (Pos 7.1, 10 imp)│
│ - "how to reduce bounce rate using ai?" (Pos 6.4, 5 imp)               │
│ Target Landing Page: /reduce-bounce-rate-with-ai & /growth-tools       │
│ Connected Blog: /posts/intelligent-website-assistants-how-ai-...       │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
┌───────────────────────────────────┴────────────────────────────────────┐
│ Cluster 3: Contractor Google LSA & Speed-to-Lead (High Conversion)     │
│ Primary Keywords:                                                      │
│ - "google lsa cost trends 2025/2026" (Pos 11.7, 45+ imp)               │
│ - "google local services ads cost per lead home services" (Pos 9.2)    │
│ - "what is the roi of adding ai automation to a google lsa campaign"   │
│ Target Landing Page: /services/local-service-ads                       │
│ Connected Blog: /posts/google-lsa-electricians-phoenix-arizona         │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
┌───────────────────────────────────┴────────────────────────────────────┐
│ Cluster 4: Custom AI Web Engineering for Arizona SMBs (High Ticket)    │
│ Primary Keywords:                                                      │
│ - "phoenix ai web development for small business" (Pos 2.4, 22 imp)    │
│ - "arizona website design" (Pos 7.0)                                   │
│ - "custom software development phoenix" (Pos 31.5)                     │
│ Target Landing Page: /services/web-development & /services/software    │
│ Connected Blog: /posts/phoenix-ai-web-engineering-building-custom-...  │
└────────────────────────────────────────────────────────────────────────┘
```

---

### C. MCP Tooling Integration & Operational Workflow

Antigravity operates a unified multi-MCP stack for continuous SEO research, content governance, and intake verification:

1. **`sanity` MCP Server:**
   - Direct programmatic inspection and publishing of Sanity Studio content lake (`query_documents`, `publish_documents`, `patch_documents`).
   - Eliminates the need to manually log into Studio to reconcile drafts.
2. **`gsc-wizard` MCP Server:**
   - Live Search Console API telemetry (`query_top_queries`, `query_top_pages`, `score_opportunities`).
   - Tracks AI conversational query shapes (`conversational questions`, `pivot follow-ups`) and alerts on ranking drops.
3. **`microsoft-clarity` MCP Server:**
   - Behavioral user telemetry (`query-analytics-dashboard`, `list-session-recordings`).
   - Verifies real human engagement vs crawler noise across landing pages.
4. **`openseo` MCP Server:**
   - Competitor keyword mapping and SERP analysis (`research_keywords`, `get_domain_overview`).
5. **`github` & `vercel` Tooling:**
   - Automated verification of pull requests, PR checks (`npm run check`, `test:intake`), and instant preview deployment builds.
