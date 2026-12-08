---
"@confect/cli": patch
---

Report the right column for a build error on the first line of a file in `confect codegen` and `confect dev`, without the generated text that used to precede the code. `confect` no longer writes temporary `*.bundled_*.mjs` files next to `convex/convex.config.ts`, and `@confect/cli` no longer depends on `bundle-require`.

`__filename`, `__dirname` and `import.meta.url` still point at a module's source file while `confect` loads it. A CommonJS file that uses one of them can no longer `return` at its top level: `confect` now reports `Top-level return cannot be used inside an ECMAScript module` for it.
