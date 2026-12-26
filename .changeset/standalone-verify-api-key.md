---
"@better-auth/api-key": patch
---

Verify API keys without creating an auth instance by importing `verifyApiKey` from `@better-auth/api-key/verify`. Pass it your database adapter and your `apiKey()` options. It runs the same checks as `auth.api.verifyApiKey` and counts usage against the same quota and rate limit.
