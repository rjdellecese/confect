---
"@confect/cli": patch
---

Report the right column for a build error on the first line of a file in `confect codegen` and `confect dev`, without the generated text that used to precede the code. A JavaScript file (`.js`, `.cjs`, `.jsx`) that uses `__filename`, `__dirname` or `import.meta.url` still has that text on its first line. `confect` no longer writes temporary `*.bundled_*.mjs` files next to `convex/convex.config.ts`, and `@confect/cli` no longer depends on `bundle-require`.
