# Domain & DNS

Target: `https://s2s2s.mitterbergerlab.at` (a subdomain of `mitterbergerlab.at`).

**Not configured this session** (scope: prepare-everything, no external actions). No DNS
records are invented here — Vercel returns the exact record to create when the domain is
added. Follow these steps when ready.

## Steps

1. Add the domain to the linked Vercel project:
   ```bash
   vercel domains add s2s2s.mitterbergerlab.at --scope clausnisslmueller
   # or: Project → Settings → Domains → Add
   ```
2. Vercel prints the **exact** DNS record to create. For a subdomain this is normally a
   **CNAME**:
   - Type: `CNAME`
   - Name/Host: `s2s2s` (within the `mitterbergerlab.at` zone)
   - Value: the `cname.vercel-dns.com` target **Vercel shows you** (use that literal value)
3. Add that single record at the DNS provider for `mitterbergerlab.at`. **Do not touch**
   any other record — leave the apex, `www`, MX, SPF, DKIM, DMARC and other subdomains
   untouched.
4. Back in Vercel, verify the domain; TLS is issued automatically once DNS resolves.
5. Confirm `APP_URL=https://s2s2s.mitterbergerlab.at` is set in Production env, then
   redeploy so the OAuth callback origin matches.

## Validation

```bash
dig +short s2s2s.mitterbergerlab.at
curl -sI https://s2s2s.mitterbergerlab.at | head -5   # expect 200 + valid TLS
```

If DNS access is unavailable, hand the record Vercel shows to whoever administers the
`mitterbergerlab.at` zone — it is a single additive CNAME.
