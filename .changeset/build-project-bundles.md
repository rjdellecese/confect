---
"@confect/bundle": minor
---

Add `ProjectBundle.fromProject(project)` to build a complete Convex app in memory on Node.js or Bun. Inspect generated and handwritten functions, shared chunks and source maps in `projectBundle.root.modules` and the app configuration in `projectBundle.root.definition`. `projectBundle.components` includes each bundled child definition once, even when mounted under multiple names.
