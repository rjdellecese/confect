---
"@confect/cli": minor
"@confect/core": minor
"@confect/js": minor
"@confect/react": minor
"@confect/server": minor
"@confect/test": minor
---

Require Effect 4.2. Every `@confect/*` package now peers on `effect` `~4.2.0`, and `@confect/server` on `@effect/platform-node` `~4.2.0`. Upgrade `effect` and `@effect/platform-node` to 4.2 alongside this release.

`@confect/foldkit` is no longer published; 11.0.0 is its last release. Foldkit requires Effect 4.1, so apps that use it stay on Confect 11.0.
