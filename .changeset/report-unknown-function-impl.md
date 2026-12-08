---
"@confect/cli": patch
"@confect/server": patch
---

Fix `confect dev` and `confect codegen` failing with `TypeError: Cannot read properties of undefined (reading 'functionProvenance')` when an impl still implements functions its spec has renamed or removed, such as between saving the spec and saving the impl. They now name the impl, the group, and every function the spec does not declare, and list the functions it does declare:

```text
✘ Impl notes.impl.ts implements functions that group `notes` does not declare: list, remove; it declares: listAll. Rename or remove their `FunctionImpl.make` calls to match the spec.
```
