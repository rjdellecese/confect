---
"@confect/core": patch
---

Type the `functions` property of a group spec by the names of the functions added to it. Reading a function by its name now gives that function's own spec, and reading a name the group doesn't have is a type error. Previously every name, declared or not, gave a union of all the group's function specs.

```ts
const group = GroupSpec.make()
  .addFunction(
    FunctionSpec.publicQuery({ name: "get", returns: () => Schema.String }),
  )
  .addFunction(
    FunctionSpec.publicMutation({ name: "remove", returns: () => Schema.Null }),
  );

group.functions.get; // the spec of the "get" query
group.functions.remove; // the spec of the "remove" mutation
group.functions.missing; // type error
```
