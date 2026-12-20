---
"@confect/compiler": minor
---

Add `@confect/compiler` for Node.js and Bun tools to discover Confect projects without running application code and inspect trusted declarations in a fresh worker on the calling runtime.

Use `Project.discover` to find paired Specs and Impls, tables and optional entry points. Pass `Project.tableSources(project)` or `Project.groupSpecSources(project)` to `Evaluation.inspect` for declarations in request order and absolute `dependencyPaths` to watch. `Source.fromFile` validates the role, file and logical module path together.
