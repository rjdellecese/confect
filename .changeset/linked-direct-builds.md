---
"@confect/bundle": patch
"@confect/compiler": patch
---

Fix direct builds when `confect/` and the functions directory share a symlinked parent. Use generic component references instead of another installed version's types when the app and a workspace installer resolve different copies of a component.
