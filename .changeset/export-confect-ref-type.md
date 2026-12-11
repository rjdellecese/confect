---
"@confect/core": patch
---

Fix declaration emit for exported values whose type includes a Confect function ref. In a project with `declaration` or `composite` enabled, `export const deleteNote = refs.public.notes.delete_`, or an exported class or value derived from a ref, failed with TS4023 or TS4020 because the ref's type could not be named.
