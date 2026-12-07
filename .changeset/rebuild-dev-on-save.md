---
"@confect/cli": patch
---

`confect dev` now starts rebuilding as soon as a file under `confect/` is saved, instead of when its periodic check for changes next reaches the file, which could take seconds in a large project.
