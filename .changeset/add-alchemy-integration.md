---
"@confect/alchemy": minor
---

Add `@confect/alchemy`, an optional package for deploying a Confect backend from an [Alchemy](https://alchemy.run) stack.

`Confect.Backend`, from `@confect/alchemy/Confect`, runs `confect codegen`, type-checks the functions, sets the deployment's environment variables, and pushes with `convex deploy`, to Convex cloud or a self-hosted backend. The `Convex` resources, from `@confect/alchemy/Convex`, provision projects, deployments, and deploy keys, set environment variables, and push plain Convex applications. The `typeCheck` option chooses how functions are type-checked. The check runs before anything reaches the deployment, and a failed check fails the push with a `TypeCheckFailedError`. If the push fails after the variables were set, the previous values are put back. See the [Deploy with Alchemy](https://confect.dev/guides/alchemy) guide.

The package requires `alchemy` 2.0.0-beta.88 and `effect` 4.2 as peer dependencies. It registers the same resource type names as Alchemy's `@alchemy.run/convex`, so a stack cannot use both.
