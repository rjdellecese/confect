---
"@confect/bundle": minor
"@confect/compiler": minor
---

Add `Bundle.fromProject` to build handwritten Convex functions, local and npm components, and their nested dependencies alongside Confect modules. The build supplies Convex SDK runtime bindings in memory, so you can build a Workpool app without running codegen.

`ConfectApp.fromProject` also accepts `virtualSdk` sources and can check child definitions with `checkComponentDefinitions`.
