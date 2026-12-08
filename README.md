# MONK — Campus and Business Workspaces

MONK is an India-first workspace product with separate Campus and Business journeys. The repository contains a React/Vite/TypeScript browser app, Supabase-backed authentication and multi-tenant workflows, Supabase Edge Functions, a Cloudflare Worker, and Vercel hosting configuration.

## Local development

```bash
npm ci
npm run dev
```

Useful checks:

```bash
npm run build
npm run test:release
npm run test:e2e
```

`npm run test:e2e` first creates a separate `.e2e-dist` bundle with `.env.e2e`. That file uses only the reserved `monk-e2e.invalid` endpoint and fake credentials. E2E browser traffic to Supabase is blocked except for deterministic support-intake fixtures; analytics and Turnstile are disabled/stubbed. The Playwright configuration also blocks service workers to keep request interception deterministic. The bundle and test reports are ignored by Git.

A `MONK_BASE_URL` may be set for the existing read-only deployment smoke checks. The suite still intercepts Supabase auth, REST, storage and support requests; this does not count as live account, provider, tenant-isolation or end-to-end acceptance.

The application requires explicit `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` values to connect. With no configuration it does not fall back to the production project. The Cloudflare deployment workflow requires those two GitHub Actions values and fails closed if either is absent. Builds reject service-role/secret Supabase keys in `VITE_*` variables. Never put a service-role key, OAuth client secret, Resend API key or Turnstile secret in browser code or a `VITE_*` variable.

## Product implementation

### Campus

- Institution discovery reads published, source-aware directory records.
- Campus modules include student, faculty, guardian, academic, attendance, examination and private-document workflows.
- Directory publication does not establish regulatory approval or guarantee that a listing is current.
- Institution onboarding, fresh-role acceptance and customer pilots require real, authorized institution validation; no fabricated records should be used to make these checks pass.

### Business

- Multi-tenant organization workspaces, projects, tasks, members and invitations.
- CRM, sales and business operations workflows for organizations, deals, activities, products, inventory, orders, invoices and finance.
- Business documents use a private bucket, tenant-scoped access and short-lived signed download links. Malware scanning and server-side content-type verification are not enabled, and storage/database deletion is not a single atomic transaction; do not treat browser MIME checks as a security boundary.
- AI, marketplace and other unfinished areas should remain labelled as preview, planned or not connected until their backend and customer workflows are accepted.

## Security and routing notes

- The service worker caches only an explicit set of same-origin, query-free public pages, plus the static app/offline shell. Authentication, password reset, support references and parameterized URLs are not navigation-cache entries. Query-bearing asset paths bypass the cache too.
- The Worker removes navigation query strings before contacting the static Vercel origin, applies `no-store` to auth/support/token-bearing routes, and adds baseline browser security headers. Vercel and `_headers` configuration provide matching headers for direct/static hosting paths.
- Invitation links preserve their token and workspace vertical through login, signup and email verification. A successful acceptance is still dependent on deployed Supabase RPCs and valid invitation records.
- Migration `20261125145000_business_document_least_privilege.sql` now safely no-ops on a fresh database if the document table has not yet been created; the later reproducible migration applies the grants after creating it.

## Release and external acceptance

This repository describes code and configuration, not proof of a live deployment. No source change should be described as deployed, provider-ready or customer-accepted without fresh evidence. In particular, code cannot safely change or verify the Supabase Auth CAPTCHA/password-protection settings, Google OAuth branding/credentials, verified email delivery, live migration state, institution data-reuse rights, customer pricing or pilot acceptance. Provider changes and production routing cutovers require explicit operator approval and a staged release.

Historical audit snapshots and their dated provider observations are retained under `docs/`; treat those observations as historical, not as current production status. See [`docs/MONK_PRODUCTION_AUDIT_2026-11-25.md`](docs/MONK_PRODUCTION_AUDIT_2026-11-25.md) and [`docs/RELEASE-ACCEPTANCE-RUNBOOK.md`](docs/RELEASE-ACCEPTANCE-RUNBOOK.md) for the earlier findings and acceptance checklist.
