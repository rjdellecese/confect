---
"@confect/cli": minor
"@confect/compiler": minor
---

Use `confect/app.ts` for both direct builds and the Convex CLI. `confect codegen` and `confect dev` now generate `convex.config.ts` in your configured functions directory after validation. Keep the generated file with `confect/_generated/.confect-outputs.json` and edit `app.ts` to change mounts.

If you already maintain a handwritten `convex.config.ts`, keep it instead of adding `app.ts`. Apps that import Convex SDK values at runtime still need `convex codegen` first.
