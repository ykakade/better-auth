---
"better-auth": patch
"@better-auth/core": patch
---

`auth migrate` now gives a foreign key the same length as the column it references on MySQL, MariaDB, and SQL Server. On MySQL and MariaDB, OAuth consents and tokens accept client IDs longer than 36 characters, such as client metadata document URLs. SQL Server no longer rejects these foreign keys because of a length mismatch.

Existing columns are not changed. If you created the OAuth provider tables on MySQL or MariaDB with an earlier version, change `clientId` to `varchar(255)` on `oauthConsent`, `oauthAccessToken`, and `oauthRefreshToken`, and keep each column's current `NOT NULL` setting.
