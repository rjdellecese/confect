---
"@confect/core": patch
"@confect/server": patch
---

Return `never` instead of a type-argument error when a type-level group lookup finds no matching name. Generated refs still expose only declared groups.
