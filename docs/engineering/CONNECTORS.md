# Official social channel connectors — engineering notes

Research baseline: 26 November 2026. Verify the APIs, version headers and permissions again before launch; providers change their rules.

## Facebook Pages

Implemented: Meta OAuth start/callback, `/me/accounts` page discovery, encrypted Page access token, text publishing to `/{page_id}/feed`, single JPEG/PNG direct file upload to `/{page_id}/photos`, remote response ID.

Requirements: Meta developer app, configured Facebook Login, valid OAuth redirect URL `<APP_URL>/api/oauth/callback`, `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, app review where applicable. Standard users outside developer roles may require higher access. Facebook Profiles are **not** supported.

Official reference: https://developers.facebook.com/docs/graph-api/reference/page/feed/

## Instagram

Implemented: only Facebook Page-linked Instagram Professional accounts discovered by Meta Login. A single JPEG/PNG asset is made available to Meta through a signed public HTTPS URL, a media container is created, its status polled, and `media_publish` requested. A remote media ID is required for success. Set `PUBLIC_MEDIA_BASE_URL` only if the URL reaches this app from the public internet. Localhost alone is insufficient.

Not implemented: personal accounts, reels/video, carousel albums, Instagram Login variant, stories, image cropping/transcoding, robust async container reconciliation and media retention. A single `post.json` item with multiple assets will not publish to Instagram. A provider can reject content based on dimensions, permissions or limits even when the local preflight passes.

Official Meta collection: https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api

## LinkedIn

Implemented: OAuth2 authorization-code with `openid profile w_member_social`, OIDC userinfo profile identification, `/rest/posts` text-only publication and `X-RestLi-Id` receipt. The date-version header is configurable via `LINKEDIN_VERSION` and **must be updated to a currently supported value** before testing. Company-page publishing requires organization permissions and separate development. LinkedIn media needs asset registration/upload, not provided here.

Official reference: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api

## TikTok

Not implemented. Direct Post requires a reviewed application, `video.publish`, creator-info checks, valid media upload or verified URL and creator-facing choices/consent. Unaudited clients may have private-only publishing behavior. Never present a generic webhook as compliant direct publishing.

Official reference: https://developers.tiktok.com/docs/en/content-posting-api-get-started

## Snapchat

Not implemented. Snapchat's Public Profile APIs are not the same thing as unrestricted personal Snapchat posting. Confirm access eligibility, proper OAuth, upload and public profile publishing permissions. Start with capability discovery and test content only after official onboarding.

Official reference: https://marketingapi.snapchat.com/docs/profile.html

## Connector acceptance criteria

1. Actual authorized account surfaced in Channels; no fictional connection badge.
2. Explicit account identity, account role, scopes, token expiry, and disconnect path.
3. Provider-specific capabilities and preflight validation for media and text.
4. Non-success responses are shown with actionable state and no false `published` badge.
5. A real provider receipt links to a verified remote post.
6. Rate-limit response handling, secure token refresh, and reconciliation tests.
7. Approval and audit trail are enforced regardless of whether action came from UI or API.
8. App review and API agreement obligations are documented and passed before shipping.
