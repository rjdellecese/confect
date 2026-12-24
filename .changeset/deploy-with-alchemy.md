---
"@confect/alchemy": minor
---

Add `@confect/alchemy` for deploying a saved Confect artifact to an existing Convex deployment with `alchemy@2.0.0-beta.88`. Pass the artifact and redacted deployment key to `Functions.provider`, not to the `Functions.make` resource. Removing the resource leaves the deployment and its code intact.
