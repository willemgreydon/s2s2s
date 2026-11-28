# Production readiness — hard gates before going public

**Current status: local development scaffold, not approved for internet production.**

## Security (must pass)

- [ ] Replace single-owner bootstrap with hardened identity provider or full secure session lifecycle, MFA, reset/recovery, invitation and role-based workspace authorization.
- [ ] Add persistent distributed login attempt throttling, API rate limits, CSRF regression testing, security headers/CSP, proper audit of authentication events, account takeover review.
- [ ] Conduct threat model, secret scanning, dependency/SCA and penetration tests. Add secrets in managed secret store; implement encryption-key versioning and platform token rotation.
- [ ] Validate platform permissions/scopes at connect and before scheduling. Implement revocation/deauthorization callbacks and platform data deletion requirements.
- [ ] Test multi-tenant query isolation with negative tests. Add least-privilege database users and a tenant isolation strategy.
- [ ] Draft GDPR data inventory, processor/subprocessor policies, DPA review, deletion and export workflows; assess hosting region and transfer obligations.
- [ ] Ensure consent, platform content rights and human oversight for scheduled and AI-generated posts.

## Reliability and publishing (must pass)

- [ ] Add durable object storage/CDN for media; verify asset accessibility, MIME magic numbers, file dimensions, virus scanning where appropriate.
- [ ] Add worker heartbeat/lease, crash detection, job reconciliation and operator action for ambiguous posts; no blind replay of live publish requests.
- [ ] Add provider-specific rate-limit and quota handling, token refresh, reconnect UX, and health monitoring.
- [ ] Validate every provider adapter against sandbox/test accounts, publish image/text/video feature matrix, and assert actual API receipt.
- [ ] Add full integration and E2E test suite, database migration tool, backups + restore drills, worker process supervision, trace IDs and alerting.
- [ ] Define retry policy for errors that are provably safe; introduce a dead-letter dashboard and cancellation safeguards.
- [ ] Implement moderation and publishing policies for different brand workspaces, kill switch and dedicated approval roles.
- [ ] Add ability to cancel a scheduled individual publication from UI, edit/re-schedule, and inspect external post status.
- [ ] Confirm every OAuth client and permission is approved by the platform for intended external use.

## UX, accessibility and operations

- [ ] WCAG 2.2 AA review, keyboard flows, forms and screen readers; test against real content at mobile and 200% zoom.
- [ ] Add channel-specific media previews, character/asset constraints, Alt text and branded caption variants.
- [ ] Implement localization, per-workspace time zones, DST scheduling tests and daylight-saving edge cases.
- [ ] Add meaningful analytics only after the relevant official APIs are connected and authorized.
- [ ] Lock brand, domain, logo, naming clearance and legal notices before public launch.

## Target domain: s2s2s.mitterbergerlab.at

1. Select host for **two always-on services**: Next.js web and persistent worker. A stateless frontend-only deployment is insufficient for this scaffold.
2. Provision managed PostgreSQL with encrypted connections, automated backups and private networking.
3. Replace local media with shared object storage + HTTPS URL signing; migrate credentials to host secret manager.
4. Set `APP_URL=https://s2s2s.mitterbergerlab.at`; set secure session cookies and production OAuth redirect URIs exactly.
5. In the `mitterbergerlab.at` DNS zone, create the `s2s2s` record prescribed by your hosting provider (CNAME or A/AAAA; do **not** assume a generic provider hostname). Verify HTTPS before OAuth activation.
6. Deploy migration and web/worker from the same release; configure supervision, logging, alerts, status checks and backout.
7. Test only test accounts first, then migrate one genuine authorized brand at a time.
8. Publish privacy notice, terms and support contact; verify relevant trademark clearance.

The repository deliberately does not contain production credentials, DNS records or a push-to-production action.
