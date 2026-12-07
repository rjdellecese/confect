---
"@confect/cli": minor
"@confect/server": minor
---

Add support for root dependencies, a layer default-exported from `confect/dependencies.ts` that provides its services to every function group.

```ts
// confect/dependencies.ts
import * as Layer from "effect/Layer";

import { EmailClientLive } from "./EmailClient";
import { TracerLive } from "./Tracer";

export default Layer.mergeAll(EmailClientLive, TracerLive);
```

Handlers, middleware implementations, and a group's own `Dependency.layer` layers can use those services without registering them in each group. Confect builds the layer for each invocation, before the group's dependency layers, and closes its scope when the invocation ends. A group that registers its own layer for the same service uses its own. Run `confect codegen` after adding or removing the file; `confect dev` picks it up on its own.
