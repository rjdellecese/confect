---
"@confect/compiler": minor
---

Write a conventional Convex project with `ConvexModules.write`. It skips unchanged files and removes stale, unedited outputs across runs. Keep `confect/_generated/.confect-outputs.json` with the generated files. Move aside outputs from older generators before the first write.

```ts
import { ConvexApp, ConvexModules } from "@confect/compiler";

const writeProject = (convexApp: ConvexApp.ConvexApp) =>
  ConvexModules.write(ConvexModules.fromConvexApp(convexApp));
```
