# Retire WhatConverts from ZiaFlow

The website loads the shared GTM container through `Analytics.astro`. The published
[version 13](https://tagmanager.google.com/#/versions/accounts/6206081081/containers/171362305/versions/13)
loads WhatConverts through All Pages Custom HTML tag **25** in **GTM-5Q2JZPVG**.
It sets `$wc_leads` and requests `//s.ksrndkehqnwntyxlhgto.com/182617.js`.
Profile 182617 includes form rules 218280–218283, including the invalid
`.lg:col-span-6` selector. The site has no separate loader to delete.
Merging these tests alone leaves the published tag active.

## Draft change for a GTM editor

1. Compare the current published version with v13. In a clean workspace based on
   the current version, confirm tag 25 still contains the loader above.
2. Pause only tag 25. Keep the shared All Pages trigger, consent settings,
   other tags and website form identifiers intact. Review the workspace diff
   for one pause and no other changes. Leave unpublished for approval.
3. Verify with a synthetic fixture and intercepted traffic. Check tag 25 does
   not fire on container load and the vendor script, verification and lead
   requests are absent. Compare unrelated tag firing with the baseline.
   Website Preview suppresses GTM, so a clean Preview alone cannot prove this.
4. For website regression coverage, run
   `npx playwright test tests/whatconverts.spec.ts --project=chromium`.
   The tests intercept submissions and block third-party traffic.

Discard the pending pause to roll back the draft. After a separately approved
release, rollback would require a reviewed change to resume only tag 25.
That restores the faulty selector too. Preserve vendor history in either case.
