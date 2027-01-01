---
"@confect/cli": minor
"@confect/compiler": minor
---

Use `confect/app.ts` for both direct builds and the Convex CLI. For the Convex CLI, run `confect build --target convex` to generate `convex.config.ts` in your configured functions directory after validation. Keep the generated file with `confect/_generated/.confect-outputs.json` and edit `app.ts` to change mounts.

If you already maintain a handwritten `convex.config.ts`, keep it instead of adding `app.ts`. For conventional generation, restore the Convex SDK first if your app imports its values at runtime.
