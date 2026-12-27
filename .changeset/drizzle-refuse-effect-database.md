---
"@better-auth/drizzle-adapter": patch
---

The Drizzle adapter now throws when it gets an Effect database. Before, every lookup came back empty, so existing users were reported as not found.
