---
"@confect/cli": major
---

Generate a conventional Convex project with `confect build --target convex`, adding `--watch` to regenerate on edits without pushing. Startup reports the actual Node.js or Bun build runtime.

### Breaking Changes

- Set `"type": "module"` in the app's `package.json` and convert local CommonJS code to ESM. Use one app `tsconfig.json` and import workspace packages by name through built ESM `exports`.
- Import each sibling Spec directly as a value in its Impl. Use relative imports for `confect/_generated/` helpers and literal paths for lazy `import()` calls.
- Generation refuses to overwrite unmanaged files, including previous Confect output. If your app imports the Convex SDK at runtime, restore it before conventional generation. If you need `convex codegen`, check the configured deployment first: it uploads code for analysis.

To migrate, stop watchers, back up the project and move aside only verified old helpers and wrappers. Keep hand-written modules and `convex/_generated/`. Run `confect build --target convex`, review and typecheck the result, and keep `confect/_generated/.confect-outputs.json` with both output trees. See the [migration guide](https://confect.dev/concepts/packages#migrate-an-app-to-the-compiler).
