---
"@confect/bundle": patch
"@confect/compiler": patch
"@confect/deploy": patch
---

Preserve line breaks in direct deployments so Convex can map stack traces back to application code. Rebuild saved artifacts to pick up the mapping fix. See the new examples for saving a release offline and deploying it without a source checkout.
