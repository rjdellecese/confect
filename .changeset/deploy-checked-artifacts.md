---
"@confect/deploy": minor
---

Add `@confect/deploy` to build and push a project with `Deployment.buildAndPush` or deploy a saved artifact with `Deployment.push` without the original checkout.

Decode the saved bytes once with `Artifact.decode`. Use `Deployment.evaluate` to upload the verified artifact for remote analysis without committing. Provide the deployment URL and redacted key explicitly:

```ts
import { Artifact } from "@confect/bundle";
import { Deployment } from "@confect/deploy";
import * as Effect from "effect/Effect";

const artifact = await Effect.runPromise(Artifact.decode(artifactBytes));
const evaluation = Deployment.evaluate(artifact).pipe(
  Effect.provideService(Deployment.Target, { url, adminKey }),
);
```
