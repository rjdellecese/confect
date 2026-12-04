---
"@confect/cli": patch
---

Fix `confect dev` and `confect codegen` failing on Windows when a generated file they need to remove is briefly open in another program. They now retry for about a second, and if the file is still in use they report "Could not remove `<path>` because another program is still using it" instead of a raw file system error.
