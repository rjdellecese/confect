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

`Auth.of` accepts a service that provides either name and fills in the missing one. A service built without `Auth.of` must now provide `userIdentity` itself: `Layer.succeed(Auth, { getUserIdentity })` no longer typechecks, and a `Layer.mock(Auth)` double or a spread such as `{ ...auth, getUserIdentity }` that sets only `getUserIdentity` leaves `auth.userIdentity` reading something else.
