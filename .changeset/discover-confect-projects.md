---
"@confect/compiler": minor
---

Add `@confect/compiler` for Node.js and Bun tools to discover Confect projects without running application code.

Use `Project.discover` to find paired Specs and Impls, tables and optional entry points. `Project.tableSources(project)` and `Project.groupSpecSources(project)` select source files. `Source.fromFile` validates the role, file and logical module path together.
