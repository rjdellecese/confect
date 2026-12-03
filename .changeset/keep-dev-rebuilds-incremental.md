---
"@confect/cli": patch
---

Fix `confect dev` occasionally logging "Dependency watcher could not rebuild" and regenerating every module after an edit that lands just as a previous rebuild finishes.
