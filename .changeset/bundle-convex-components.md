---
"@confect/bundle": minor
"@confect/compiler": minor
---

Add `Bundle.fromProject` to build handwritten Convex functions, local and npm components, and their nested dependencies alongside Confect modules. The build supplies Convex SDK runtime bindings in memory, so you can build a Workpool app without running codegen.

The compiler checks the bundled app's runtime bindings and child definitions before bundling. Conventional generation still uses the Convex SDK from disk.
