# @confect/alchemy

Use resources declared in an [Alchemy](https://alchemy.run) stack from Confect functions. Confect does not depend on Alchemy; install this package only if you deploy with it.

```sh
pnpm add @confect/alchemy alchemy @alchemy.run/convex
```

Alchemy 2 is in beta. Each release of this package names the one Alchemy version it works with as a peer dependency.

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

// In the stack, in place of `Convex.Functions`:
// yield* AppFunctions("Functions", { deployment, rootDir: "." });
```

Get the layer for deployed functions by naming the stack's functions as a type:

```ts
import type { AppFunctions } from "../alchemy.run";

export default Bindings.runtime<typeof AppFunctions>()(cache);
```

`Bindings.runtime` rejects bindings that `Functions.make` was not given, so a binding you forgot to declare is a type error where it is used.

The stack runs `convex typecheck` before it deploys and stops if the functions do not pass, so that error cannot reach a deployment. This needs `typescript` installed in the project.

See the [Alchemy guide](https://confect.dev/server/alchemy) for a complete example.
