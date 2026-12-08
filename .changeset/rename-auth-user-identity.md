---
"@confect/server": minor
---

Rename the `Auth` service's `getUserIdentity` Effect to `userIdentity`, matching Effect's names for reads of ambient state such as `Clock.currentTimeMillis`. `getUserIdentity` remains as a deprecated alias for the same Effect.

```ts
const auth = yield * Auth;
const identity = yield * auth.userIdentity;
```

`Auth.of` accepts a service that provides either name and fills in the other. A service built without `Auth.of`, such as `Layer.succeed(Auth, { getUserIdentity })`, must now provide `userIdentity` as well.
