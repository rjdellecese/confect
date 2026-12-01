---
"@confect/core": major
---

Remove the `FunctionSpec.Builder` type. `FunctionSpec.FunctionSpec` is now the type of the value every function constructor returns, including its `.middleware()` method.

### Breaking Changes

- `FunctionSpec.Builder` is removed.
- `FunctionSpec.FunctionSpec` now requires `.middleware()`, so an object that supplies only a spec's data fields no longer satisfies it.

To migrate, replace `FunctionSpec.Builder<...>` in your own annotations with `FunctionSpec.FunctionSpec<...>`; the type parameters are the same. Specs created with constructors such as `FunctionSpec.publicQuery` need no change.
