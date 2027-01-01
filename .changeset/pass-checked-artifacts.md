---
"@confect/deploy": major
"@confect/bundle": patch
"@confect/alchemy": patch
---

Pass a verified artifact directly to `Deployment.evaluate` and `Deployment.push`. Alchemy also reuses your verified artifact. If your app loads separate copies of `@confect/bundle`, the receiving copy verifies the artifact again.

### Breaking Changes

- `Deployment.evaluate` and `Deployment.push` take an artifact object instead of JSON text. Handle saved-file format and digest errors when decoding.

To migrate, pass the result of `Artifact.fromProjectBundle` directly or call `Artifact.decode` once on the original file bytes. Use `Artifact.encode` only for storage or transfer. The file format remains version 1.

**Before:**

```ts
const evaluate = Deployment.evaluate(text);
const push = Deployment.push(text);
```

**After:**

```ts
const artifact = await Effect.runPromise(Artifact.decode(artifactBytes));
const evaluate = Deployment.evaluate(artifact);
const push = Deployment.push(artifact);
```
