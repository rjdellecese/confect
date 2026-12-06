---
"@confect/server": minor
---

Add `Dependency.layer`, which provides your own Effect services to every handler and middleware implementation in a group.

Previously a handler could use one of your services only by providing it inside the handler's own Effect. Now a handler or middleware implementation can leave the service as a requirement and the group provides it once:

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

Confect builds the layer for each invocation of a query, mutation, action, or Node action and closes its scope when the invocation ends. `GroupImpl.finalize` is a type error until a `Dependency.layer` provides every such service. `Dependency.layers` returns a finalized group's registered layers without building them.
