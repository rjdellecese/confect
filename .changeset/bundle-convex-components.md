---
"@confect/bundle": minor
"@confect/compiler": minor
---

Add `Bundle.fromProject` to build handwritten Convex functions, local and npm components, and their nested dependencies alongside Confect modules. The build supplies Convex SDK runtime bindings in memory, so you can build a Workpool app without running codegen.

Define mounts in `confect/app.ts` to build without a `convex/` directory. You can also keep a handwritten `convex.config.ts` in the functions directory instead. Discovery rejects competing definitions. Rename any existing `confect/app.ts` helper and update its imports.

The compiler checks the bundled app's runtime bindings and child definitions before bundling. Conventional generation still uses the Convex SDK from disk.
