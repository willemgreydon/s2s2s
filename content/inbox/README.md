# Folder contract (v1)

Put one directory per post under `content/inbox/<workspace-slug>/<post-slug>/`.

Required: `post.json` (title, optional `scheduledAt`, `autoPublish`, `targetAccountIds`), `caption.md`.
Optional: `hashtags.txt` and `assets/` with JPEG, PNG or WebP files (max 20 MB each).

Example manifest with opt-in scheduling:

```json
{
  "title": "New release",
  "scheduledAt": "2026-12-01T09:00:00+01:00",
  "autoPublish": true,
  "targetAccountIds": ["PUT_CONNECTED_ACCOUNT_UUID_HERE"]
}
```

Automatic scheduling takes effect only when all of these are true:
1. `AUTO_PUBLISH_IMPORTED=true` in `.env.local`.
2. `autoPublish=true` in this particular post manifest.
3. `scheduledAt` is future and `targetAccountIds` specifies already connected accounts in the same workspace.
4. Every target has a supported provider adapter.

Otherwise the import produces a draft for review. The process is idempotent by hash of all source files.
Changed files produce a **new** revision as a draft; the old version stays in the audit trail.
The worker scans every 30 seconds if `FOLDER_AUTO_IMPORT=true`. The **Import folders now** button also triggers a scan.

Folder names must be 1–100 characters from letters, digits, `_` and `-`; no symlinks or nested assets.
Media is stored locally in `storage/media`; you must migrate this to durable object storage before ephemeral hosting.
