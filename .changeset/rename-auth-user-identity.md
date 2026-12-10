---
"@confect/server": minor
---

Rename the `Auth` service's `getUserIdentity` Effect to `userIdentity`. `getUserIdentity` remains as a deprecated alias for the same Effect.

```ts
Effect.gen(function* () {
  const auth = yield* Auth;
  const identity = yield* auth.userIdentity;
});
```

`Auth.of` accepts a service that provides either name and fills in the missing one. A service built without `Auth.of` must now provide `userIdentity` itself: `Layer.succeed(Auth, { getUserIdentity })` no longer typechecks, and a `Layer.mock(Auth)` double that sets only `getUserIdentity` dies with an `UnimplementedError` when a caller reads `userIdentity`. The two names hold separate values when both are given, so a service that overrides only `getUserIdentity` of another, as in `{ ...auth, getUserIdentity }`, must set `userIdentity` as well.
