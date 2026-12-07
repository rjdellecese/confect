---
"@confect/cli": patch
"@confect/server": patch
---

Fix `confect dev` and `confect codegen` failing with `TypeError: Cannot read properties of undefined (reading 'functionProvenance')` when an impl still implements a function its spec has renamed or removed, such as between saving the spec and saving the impl. They now name the impl, the group, and the function, and list the functions the spec declares:

```text
✘ Impl notes.impl.ts implements function `list`, which group `notes` does not declare; it declares: listAll. Rename or remove its `FunctionImpl.make` call to match the spec.
```
