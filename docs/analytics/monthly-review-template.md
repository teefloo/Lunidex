# Monthly Product & SEO Review Template (PostHog + GSC)

- **Period**: `YYYY-MM`
- **Reviewer**: `@handle`
- **Review date**: `YYYY-MM-DD`
- **Infrastructure cost**: €0 (uses existing PostHog EU free tier and Google Search Console only)
- **Mode**: Advisory only — findings never auto-deploy or mutate production data.

## 1. PostHog Observations & Anomalies

Filter by `app_environment = production` and note the release SHA(s) covered.

- **Consent-gated activation funnel** (activation = **first server-persisted card**):
  - `tcg_start_opened` → `tcg_set_search_used` → `tcg_set_selected` → `tcg_album_opened` → `tcg_first_value_reached` → `tcg_activation_completed`
  - Drop-off step(s) & change vs previous month:
- **Retention**:
  - Return rate (`tcg_returned_after_activation` or D7/D30 returning users):
- **Mobile vs desktop friction**:
  - Notable gaps in completion rate, Web Vitals (LCP / INP / CLS), or rage/drop points:
- **Errors & reliability**:
  - Top `feature_error` events (by feature / operation / HTTP status / release):
  - Unhandled `$exception` spikes:

## 2. Google Search Console (`lunidex.app`)

Focus primarily on French (`fr`) long-tail queries, then English (`en`).

- **FR long-tail queries**:
  - New or rising queries, top landing pages:
- **CTR opportunities** (high impressions, low CTR):
  - Query / page / current CTR / title or meta-description hypothesis:
- **Quick-win positions (8–15)**:
  - Query / page / average position / internal-link or content improvement idea:
- **Indexing & technical errors**:
  - New crawl/indexing issues, canonical mismatches, or soft 404s:

## 3. Data Limits & Bias Notes

- **Consent rate bias**: PostHog only records users who granted `productMeasurement` consent (v3); absolute counts understate real traffic and may skew toward returning/engaged users.
- **Sample size**: Flag small-sample ratios (`n < 30`) as directional only, not statistically significant.
- **Local vs production**: Confirm anonymous/local-first sessions and preview/dev events are excluded from production conclusions.
- **Attribution lag**: GSC data lags 2–3 days; verify the exact date range before comparing months.

## 4. Prioritized Product Recommendations (Advisory)

Keep to 3–5 concrete, low-cost items max. No automatic changes are made to production.

| Priority | Area | Evidence | Proposed Action | Owner / Status |
| --- | --- | --- | --- | --- |
| P1 | | | | Proposed |
| P2 | | | | Proposed |
| P3 | | | | Proposed |
