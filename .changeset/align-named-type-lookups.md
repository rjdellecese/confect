---
"@confect/core": patch
"@confect/server": patch
"@confect/cli": patch
---

Return `never` instead of a type-argument error when a type-level group lookup finds no matching name. Generated refs still expose only declared groups.

`confect codegen` updates the type annotations in generated registration modules. Existing generated files continue to typecheck without regeneration.
