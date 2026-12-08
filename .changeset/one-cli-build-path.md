---
"@confect/cli": patch
---

Report the right column for a build error on the first line of a file in `confect codegen` and `confect dev`, without the generated text that used to precede the code. `confect` no longer writes temporary `*.bundled_*.mjs` files next to `convex/convex.config.ts`, and `@confect/cli` no longer depends on `bundle-require`.

`__filename`, `__dirname` and `import.meta.url` in a module that `confect` loads no longer point at its source file, which they never do once Convex runs the module either. `import.meta.url` is now the URL of the built module, and referencing `__filename` or `__dirname` while `confect` loads a module fails, for example with `Failed to load bundled module email.impl.ts: __dirname is not defined in ES module scope`.
