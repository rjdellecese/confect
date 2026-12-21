---
"@confect/compiler": major
---

Use `ConfectApp.fromProject` to load and validate a trusted app without a previous Confect build. Read the typed `confect/_generated` sources from `confectApp.helperModules` without rendering deployment modules.

### Breaking Changes

- `Project.discover` requires `"type": "module"` in the app package. The compiler uses one app-level TypeScript alias map. Local CommonJS bridges are unsupported, even if the compiler doesn't flag them.

To migrate, convert local modules to ESM, move aliases to the app's `tsconfig.json` and import built workspace exports by package name. Use static relative imports for generated helpers and literal paths for lazy handler imports. Provide `NodeServices.layer` for discovery and loading and run Convex codegen first if you use runtime SDK imports.
