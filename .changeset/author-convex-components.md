---
"@confect/cli": minor
"@confect/core": minor
"@confect/server": minor
"@confect/test": minor
---

Add `--component-dir` to `confect codegen` and `confect dev` to build reusable Convex components with Confect schemas, middleware and Effect handlers.

Use `Component.bind` to call an installation with decoded values and installation-specific IDs. For existing Convex components, use `Component.wrap` to supply codecs or `Component.native` to keep wire values. Register installations in tests with `TestConfect.registerComponent`.
