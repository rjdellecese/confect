---
"@confect/bundle": minor
"@confect/compiler": minor
---

Use `Bundle.fromConvexApp` from `@confect/bundle` to build root Convex modules, shared chunks and source maps in memory on Node.js or Bun. `Project.discover` no longer requires a Convex functions directory by default. Pass `{ requireConvexFunctionsDirectory: true }` to check for it before generating files.
