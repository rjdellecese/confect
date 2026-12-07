---
"@confect/server": minor
"@confect/cli": minor
---

Add root dependencies for one kind of function. Beside `confect/dependencies.ts`, a layer default-exported from `confect/dependencies.query.ts`, `confect/dependencies.mutation.ts`, `confect/dependencies.action.ts`, or `confect/dependencies.nodeAction.ts` provides its services to the handlers of queries, mutations, Convex-runtime actions, or Node actions only. A function's bundle includes only the files that apply to it, so the Node action file can import Node.js built-ins.

Run `confect codegen` after upgrading.
