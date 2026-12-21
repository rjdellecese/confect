---
"@confect/compiler": minor
---

Load validated Confect programs with `ConfectApp.fromProject`, plan checked Convex schemas and registrations with `ConvexApp.fromConfectApp`, and render the resulting TypeScript modules in memory with `ConvexModules.fromConvexApp`.

Validation rejects asynchronous group registration and local JSX or TSX dependencies. Planning checks linked output roots and follows local runtime imports after TypeScript import elision.
