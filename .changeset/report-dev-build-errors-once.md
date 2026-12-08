---
"@confect/cli": patch
---

Print a build error once when a save in `confect dev` breaks the build. Previously the error printed a second time, slightly later, when regenerating the changed files failed on it too.
