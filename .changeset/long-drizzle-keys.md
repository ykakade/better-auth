---
"auth": patch
"@better-auth/drizzle-adapter": patch
---

`auth generate` now gives a Drizzle foreign key the same length as the column it references on MySQL. Before, a foreign key to a column such as `oauthClient.clientId` was limited to 36 characters.
