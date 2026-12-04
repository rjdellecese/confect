---
"@confect/cli": patch
---

Fix `confect dev` missing a save that lands while it is rebuilding. Previously it could, rarely, print "Generated files are up-to-date" while the generated files still reflected the older source, or print nothing while a build was failing, until the next save.
