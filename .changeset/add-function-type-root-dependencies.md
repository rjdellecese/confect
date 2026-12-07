---
"@confect/server": minor
"@confect/cli": minor
---

Add root dependencies for one function type. Beside `confect/dependencies.ts`, a layer default-exported from `confect/dependencies.query.ts`, `confect/dependencies.mutation.ts`, `confect/dependencies.action.ts`, or `confect/dependencies.nodeAction.ts` provides its services to queries, mutations, Convex-runtime actions, or Node actions only. Handlers can use them, and so can a group's dependency layers and middleware when every function in the group gets them. Only Node action groups import the Node action file, so it can import Node.js built-ins.

Run `confect codegen` after upgrading.
