# @confect/alchemy

Deploy Convex and Confect applications from an [Alchemy](https://alchemy.run) stack, and use the stack's resources from Confect functions. Confect's other packages do not depend on Alchemy; install this package only if you deploy with it.

```sh
pnpm add -D @confect/alchemy alchemy@2.0.0-beta.88 effect@~4.2.0 @effect/platform-node@~4.2.0
```

Alchemy 2 is in beta. Each release of this package names the one Alchemy version it works with as a peer dependency, and needs Effect 4.2.x. Alchemy's CLI loads `@effect/platform-node` under Node.js, so install it too.

## Resources

Alchemy resources for Convex cloud projects, deployments, deploy keys, environment variables, and code deployments. `Confect.Backend` runs Confect codegen before deploying an existing application.

```ts
import * as Confect from "@confect/alchemy/Confect";
import * as Convex from "@confect/alchemy/Convex";
```

Use `Convex.providers()` in your Alchemy stack. `@confect/alchemy` and Alchemy's own `@alchemy.run/convex` register the same resource type names, such as `Convex.Project`, so a stack cannot use both. Plain Convex applications can use `Convex.Code` without the Confect CLI.

The resources use [`@confect/platform`](https://confect.dev/clients/platform) for Convex management and deployment requests. Use that package directly if you don't need Alchemy's resource lifecycle. The providers send every Convex API request through the stack's `HttpClient`. To test a stack without calling the Convex API, provide an `HttpClient` that answers Convex's management and deployment endpoints, for example `FetchHttpClient.layer` with your own `FetchHttpClient.Fetch`, and set `CONVEX_ACCESS_TOKEN` in the stack's `ConfigProvider` to whatever token it expects. `Convex.Code` and `Confect.Backend` still run `convex deploy`, which calls Convex itself, so leave those resources out of such a test or provide a `ChildProcessSpawner` that doesn't spawn it.

See the [deployment guide](https://confect.dev/guides/alchemy) for complete examples, credentials, ownership, and deletion policies.

Management resources resolve a Convex access token through the `Convex` auth provider: from `CONVEX_ACCESS_TOKEN`, or from an Alchemy profile set up with `alchemy profile edit --add Convex`. A `Convex.Project` without `teamId` uses the token's team.

Use `Confect.Backend`'s `env` option to set environment variables before the push, or declare a `Convex.EnvironmentVariable` for a single name. The backend type-checks the functions first, then writes every `env` value without reading the previous one, then pushes, and puts the previous values back if the push fails; a `Convex.EnvironmentVariable` writes when its value differs from the value the stack last wrote. Removing either unsets the variable. Pass `convexCloudUrl` from `Convex.Code` or `Confect.Backend` to a frontend as its Convex URL, and `convexSiteUrl` for HTTP actions; both follow a custom domain.

Alchemy state can contain deploy keys and environment values. Keep local `.alchemy/` state out of Git. For shared deployments, use an access-controlled, encrypted [state backend](https://alchemy.run/state-store/) and protect its backups.

Projects and deployments are retained by default. The stack manages only the projects and deployments it created or adopted; one found by its name or reference needs Alchemy adoption. A deploy compares each declaration with the stack's state and calls Convex only for what changed; run `alchemy drift` to repair a project or deployment that was renamed or deleted outside the stack. Changing a deploy key's deployment, name, or allowed actions replaces the key. Code deployment runs on every apply and never deletes data when removed from a stack. All resources are cloud-backed, including in `alchemy dev`.

## Bindings

Name the layer whose constructors use Alchemy bindings:

```ts
import { Bindings } from "@confect/alchemy";

import { CacheLive } from "./Cache";

export const cache = Bindings.make("Cache", CacheLive);
```

Deploy your functions with every set of bindings they use:

```ts
import * as Functions from "@confect/alchemy/Functions";

export const AppFunctions = Functions.make(cache);

// In the stack, in place of `Confect.Backend`, with the same properties:
// yield* AppFunctions("Functions", { deployment, deployKey });
```

Get the layer for deployed functions by naming the stack's functions as a type:

```ts
import type { AppFunctions } from "../alchemy.run";

export default Bindings.runtime<typeof AppFunctions>()(cache);
```

`Bindings.runtime` rejects bindings that `Functions.make` was not given, so a binding you forgot to declare is a type error where it is used.

The deploy runs `confect codegen`, type-checks the functions with `convex typecheck`, sets the variables the bindings record on the deployment, and pushes. It fails with a `TypeCheckFailedError` if the functions do not pass or cannot be checked, before anything reaches the deployment, so that error cannot break what is running. This needs `typescript` installed in the project, or a `typeCheckCommand` that checks with another compiler.

See the [bindings guide](https://confect.dev/server/alchemy) for a complete example.

## Tests

Unit suites are per-module under `test/` and don't call Convex. `test/local-backend/` runs the environment and code resources against a local Convex backend, and `test/cloud/` runs every resource against the real Convex API with `@alchemy.run/test` scratch stacks; both are opt-in and have their own READMEs.

```sh
pnpm exec vitest run --project @confect/alchemy
pnpm test:alchemy:local-backend
pnpm test:alchemy:cloud
```
