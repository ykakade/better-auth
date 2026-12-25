---
"@better-auth/oauth-provider": patch
---

You can now choose who owns an OAuth client that you create from your server. Pass `reference_id` (for example, an organization ID) or `user_id` to `adminCreateOAuthClient`. Previously the owner always came from the caller's session, so an administrator had to switch their active organization first. Without these fields, the owner is resolved as before.
