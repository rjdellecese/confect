---
"@confect/server": minor
---

Add `Dependencies.layer`, which provides your own Effect services to a group's handlers and middleware.

A handler or middleware implementation can now use a service that Confect does not provide. `FunctionImpl.make` and the `MiddlewareImpl` builders turn each one into a `Dependencies.Dependency` requirement, and `GroupImpl.finalize` rejects the group until a layer registered with `Dependencies.layer` provides it:

```ts
export default GroupImpl.make(greetings).pipe(
  Layer.provide(greet),
  Layer.provide(Dependencies.layer(GreeterLive)),
  GroupImpl.finalize,
);
```

Confect builds the registered layers for each invocation of a query, mutation, action, or Node action and closes their scope when it ends. `Dependencies.layers` returns a finalized group's registered layers without building them.

A handler or middleware that uses a Confect service its function type lacks, such as `DatabaseWriter` in a query, is still a type error, now reported on the handler argument as a whole and naming the service in `Dependencies.Unavailable`.
