---
"@confect/compiler": minor
---

After `Project.discover` and `ConfectApp.fromProject`, plan Convex schemas and registrations with `ConvexApp.fromConfectApp`. Inspect the checked plan or render TypeScript with `ConvexModules.fromConvexApp`. Both steps are pure.

Validation rejects asynchronous group registration and local JSX or TSX dependencies. Planning checks linked output roots and follows local dependencies resolved by the Convex bundler, including inline type re-exports and TypeScript namespace aliases.
