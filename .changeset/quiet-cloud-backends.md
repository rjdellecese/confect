---
"@confect/alchemy": minor
---

Add `@confect/alchemy/Cloud` to provision a Convex project and deployment and push a verified artifact in one Alchemy apply. Register `Cloud.providers({ accessToken })` with a redacted, manually created team token, not an OAuth grant. Confect uses a temporary deploy-only key and keeps both credentials out of state.

```ts
import * as Confect from "@confect/alchemy";
import * as Cloud from "@confect/alchemy/Cloud";

const project = yield * Cloud.Project("Notes");
const deployment = yield * Cloud.Deployment("Dev", { project, type: "dev" });
const code =
  yield *
  Confect.Functions("Code", {
    deployment,
    release: Cloud.release(artifact),
  });
```

Removing resources retains the project, deployment and code. For an existing target, keep using `Confect.providers()` and an explicit release target.
