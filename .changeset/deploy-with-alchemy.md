---
"@confect/alchemy": minor
---

Add `@confect/alchemy` for deploying a saved Confect artifact to an existing Convex deployment with `alchemy@2.0.0-beta.88`. Register `Confect.providers()` once and declare each push with `yield* Confect.Functions("Code", { deployment, release })`. Confect keeps the artifact and redacted deployment key out of Alchemy state. Removing the resource leaves the deployment and its code intact.
