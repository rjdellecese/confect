---
"@confect/compiler": minor
---

Add `@confect/compiler` for Node.js and Bun tools to discover Confect projects without executing application code and inspect trusted table and group declarations with their watch dependencies. Each inspection runs in a fresh worker on the calling runtime. Use `Source` schemas to validate import roles and match errors by `_tag` to identify missing siblings, conflicting tables, invalid exports, and failed imports.
