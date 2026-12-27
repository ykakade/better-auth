---
"@better-auth/drizzle-adapter": patch
---

Better Auth now works with Drizzle's Effect databases, such as `drizzle-orm/effect-postgres`, through `@better-auth/drizzle-adapter/effect`. Its `callAuth` helper lets Better Auth join a transaction your own code has open.
