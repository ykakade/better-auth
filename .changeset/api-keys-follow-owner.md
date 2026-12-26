---
"@better-auth/api-key": patch
"better-auth": patch
---

Personal API keys can now follow their owner's current permissions. Enable `permissions.followOwner`, migrate your database, and create keys from the server with `followOwnerPermissions: true`. Other keys keep their fixed permissions.
