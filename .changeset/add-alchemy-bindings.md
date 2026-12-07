---
"@confect/alchemy": minor
---

Add `@confect/alchemy`, an optional package for using resources declared in an [Alchemy](https://alchemy.run) stack from Confect functions. `Bindings.make` takes a layer whose constructors use Alchemy bindings and returns `runtime`, a layer to default-export from `confect/dependencies.ts` or register with `Dependency.layer`, and `declarations`, the layer to pass as `functions` to `Convex.Functions` in your stack. It requires `alchemy` 2.0.0-beta.88 as a peer dependency.
