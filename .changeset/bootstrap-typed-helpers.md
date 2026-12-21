---
"@confect/compiler": major
---

Add `Helpers.fromProject` and `Helpers.validate` to render typed `confect/_generated` modules in memory and check a trusted project's Specs and Impls without a previous Confect build.

### Breaking Changes

- `Project.discover` requires `"type": "module"` in the app package. The compiler uses one app-level TypeScript alias map. Local CommonJS bridges are unsupported, even if the compiler doesn't flag them.
- `Evaluation.inspect` now needs filesystem and path services. It checks the same ESM import rules as helper validation.

To migrate, convert local modules to ESM, move aliases to the app's `tsconfig.json` and import built workspace exports by package name. Use static relative imports for generated helpers and literal paths for lazy handler imports. Provide `NodeServices.layer` for inspection and run Convex codegen first if you use runtime SDK imports.
