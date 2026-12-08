---
"@confect/alchemy": minor
---

Add `@confect/alchemy`, an optional package for deploying a Confect backend from an [Alchemy](https://alchemy.run) stack and using the stack's resources from Confect functions.

- **Deploy.** `Confect.Backend`, from `@confect/alchemy/Confect`, runs `confect codegen`, type-checks the functions, sets the deployment's environment variables, and pushes with `convex deploy`, to Convex cloud or a self-hosted backend. The `Convex` resources, from `@confect/alchemy/Convex`, provision projects, deployments, and deploy keys, set environment variables, and push plain Convex applications. The `typeCheck` option chooses how functions are type-checked. The check runs before anything reaches the deployment, and a failed check fails the push with a `TypeCheckFailedError`. If the push fails after the variables were set, the previous values are put back. See the [Deploy with Alchemy](https://confect.dev/guides/alchemy) guide.
- **Bindings.** `Bindings.make` names a layer whose constructors use Alchemy bindings. `Functions.make`, from `@confect/alchemy/Functions`, returns a resource you declare in place of `Confect.Backend`: it deploys your functions together with the bindings you pass it, and always type-checks them. `Bindings.runtime<typeof AppFunctions>()` returns the layer for deployed functions and rejects, at compile time, bindings the stack does not declare. See the [Alchemy bindings](https://confect.dev/server/alchemy) guide.

Function code imports only the package root, which exports `Bindings` alone; import everything else from its own entry point in the stack. The package requires `alchemy` 2.0.0-beta.88 and `effect` 4.2 as peer dependencies. It registers the same resource type names as Alchemy's `@alchemy.run/convex`, so a stack cannot use both.
