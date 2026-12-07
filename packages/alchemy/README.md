# @confect/alchemy

Use resources declared in an [Alchemy](https://alchemy.run) stack from Confect functions. Confect does not depend on Alchemy; install this package only if you deploy with it.

```sh
pnpm add @confect/alchemy alchemy
```

Alchemy 2 is in beta. Each release of this package names the one Alchemy version it works with as a peer dependency.

Pass the layer whose constructors use Alchemy bindings to `Bindings.make`:

```ts
import { Bindings } from "@confect/alchemy";

import { CacheLive } from "./Cache";

export const bindings = Bindings.make(CacheLive);
```

`bindings.runtime` is the layer for the deployed functions. Default-export it from `confect/dependencies.ts`, or register it in one group with `Dependency.layer`. `bindings.declarations` is the layer for `alchemy deploy`; pass it as `functions` to `Convex.Functions` in your stack.

See the [Alchemy guide](https://confect.dev/server/alchemy) for a complete example.
