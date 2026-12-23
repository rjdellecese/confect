---
"@confect/deploy": minor
---

Add `@confect/deploy` to build and push a project with `Deployment.buildAndPush` or deploy a saved artifact with `Deployment.push` without the original checkout.

Use `Deployment.evaluate` to upload the artifact for remote analysis without committing. Provide the deployment URL and redacted key explicitly:

```ts
import { Deployment } from "@confect/deploy";
import * as Effect from "effect/Effect";

const evaluation = Deployment.evaluate(artifactText).pipe(
  Effect.provideService(Deployment.Target, { url, adminKey }),
);
```
