---
"@confect/cli": patch
---

Fix `confect dev` stopping with an "operation not permitted" error on Windows when a directory under `confect/` is deleted while it runs.
