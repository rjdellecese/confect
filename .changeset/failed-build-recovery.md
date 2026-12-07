---
"@confect/cli": patch
---

`confect dev` no longer regenerates every file after a save that fails to build. It checks only the files the broken save affects, both while the error persists and once it is fixed. It also no longer prints "Generated files are up-to-date" while build errors are still being reported.
