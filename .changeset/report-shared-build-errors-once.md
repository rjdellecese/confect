---
"@confect/cli": patch
---

Fix `confect codegen` and `confect dev` building every file again, one at a time, after a build error or an import of a package that is not installed. A build error is now reported from the first build, wherever the broken file sits and ahead of a different problem in an earlier file, and a project that tolerates a missing optional package with `import("optional-package").catch(...)` no longer rebuilds file by file on every generation.

What they print changes in four ways:

- A build error's header is now `✘ Build errors`; each error still names its file, line, and column below it. When an error carries no location, the header names the file being built: `✘ Build errors while building notes.impl.ts`.
- A static `import` of a package that cannot be resolved is a build error at the importing line, where it was a warning followed by `Failed to load bundled module`.
- An `import()` or `require()` of a package that cannot be resolved is left for Node to resolve when it runs, with a warning at the importing line: `Could not resolve "optional-package"; leaving it for Node to resolve.`
- A build warning in a file that several modules import is printed once instead of once per importer.
