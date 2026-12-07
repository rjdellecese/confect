---
"@confect/alchemy": minor
---

Add `@confect/alchemy`, an optional package for using resources declared in an [Alchemy](https://alchemy.run) stack from Confect functions. `Bindings.make` names a layer whose constructors use Alchemy bindings. `Functions.make`, from `@confect/alchemy/Functions`, deploys your functions together with the bindings you pass it. `Bindings.runtime<typeof AppFunctions>()` returns the layer for deployed functions and rejects, at compile time, bindings the stack does not declare. It requires `alchemy` and `@alchemy.run/convex` 2.0.0-beta.88 as peer dependencies.
