---
"@confect/server": minor
"@confect/cli": minor
---

Add dependencies, which provide your own Effect services to handlers and middleware implementations. Previously a handler could use one of your services only by providing it inside the handler's own Effect. Now a handler or middleware implementation can leave the service as a requirement, and `Dependency.layer` provides it once for the group:

```ts
const send = FunctionImpl.make(invitations, "send", ({ address }) =>
  Effect.gen(function* () {
    const emailClient = yield* EmailClient;
    yield* emailClient.send(address, "You're invited");
  }),
);

export default GroupImpl.make(invitations).pipe(
  Layer.provide(send),
  Layer.provide(Dependency.layer(EmailClientLive)),
  GroupImpl.finalize,
);
```

To provide services to every group, default-export a layer from `confect/dependencies.ts`:

```ts
// confect/dependencies.ts
import * as Layer from "effect/Layer";

import { EmailClientLive } from "./EmailClient";
import { TracerLive } from "./Tracer";

export default Layer.mergeAll(EmailClientLive, TracerLive);
```

To provide services to one function type, default-export a layer from `confect/dependencies.query.ts`, `confect/dependencies.mutation.ts`, `confect/dependencies.action.ts`, or `confect/dependencies.nodeAction.ts`. Only Node action groups import the Node action file, so it can import Node.js built-ins.

Handlers can use the services of these files, and so can a group's `Dependency.layer` layers and middleware when every function in the group gets them. A group that registers its own layer for the same service uses its own. Run `confect codegen` after upgrading and after adding or removing one of these files; `confect dev` picks them up on its own.

Confect builds these layers for each invocation of a query, mutation, action, or Node action and closes their scope when the invocation ends. `GroupImpl.finalize` is a type error until `Dependency.layer` or one of these files provides every such service.
