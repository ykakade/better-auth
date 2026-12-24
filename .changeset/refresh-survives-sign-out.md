---
"@better-auth/oauth-provider": patch
---

Fixed a refresh that failed with a 500 error and ended the client's `offline_access` grant when the user signed out while the refresh was running. The refresh now succeeds, and the new tokens are not tied to the ended session. A refresh that drops `offline_access` fails with `invalid_grant` in this case.
