# Provider / subprocessor data processing

Actual infrastructure recipients only. Social platforms are independent controllers
for data published to them, not subprocessors.

| Provider | Role | Data | Region | Transfer basis | DPA status |
|---|---|---|---|---|---|
| Vercel Inc. | Web/app hosting, request processing, deployment, runtime/security logs | Request metadata (IP, headers), app traffic | Deployment eu-central-1 (Frankfurt); US parent | SCCs / EU–US DPF per Vercel terms | Public DPA offered by Vercel — **not independently confirmed executed by operator** |
| Neon Inc. | Managed PostgreSQL | All application persistence (accounts, content, connections, audit) | AWS EU Central 1 (Frankfurt); US parent | SCCs / EU–US DPF per Neon terms | Public DPA offered by Neon — **not independently confirmed executed by operator** |
| World4You Internet Services GmbH | Domain + DNS for mitterbergerlab.at | Domain/DNS records | Austria (EU) | Intra-EU | Austrian provider; standard terms |

## Explicitly NOT in use (do not list as active)
- Cloudflare R2 / Cloudflare Workers.
- Any object storage (S3, Neon Object Storage) — media is on the application host only.
- Stripe, Google Analytics, Google Tag Manager, Mailchimp, Usercentrics, or other
  services that appear on the Mitterberger:Lab marketing website. S2S2S does not use them.

## Transfer caveat
An EU database region does **not** mean every operation stays in the EU: Vercel and Neon
are US-headquartered, so support access or certain platform logs may involve transfer
outside the EEA, relying on the providers' SCCs / DPF participation.

## Operator action required (§20)
- [ ] Confirm or execute the Vercel DPA for the account hosting S2S2S.
- [ ] Confirm or execute the Neon DPA for the project hosting S2S2S.
- [ ] Record each provider's current subprocessor list and DPF/SCC status at review time.
      Do **not** mark a DPA "executed" merely because the provider publishes one.
