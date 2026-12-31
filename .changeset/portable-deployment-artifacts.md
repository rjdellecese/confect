---
"@confect/bundle": minor
"@confect/compiler": patch
---

Add `Artifact.fromProjectBundle`, `Artifact.encode` and `Artifact.decode` to save a complete Convex build and verify its integrity offline without the original checkout.

`ProjectBundle.fromProject` reads Node runtime settings and `node.externalPackages` from `convex.json`. It pins installed versions for matching Node imports and their eligible peer and optional dependencies, and rejects unsupported deployment settings.
