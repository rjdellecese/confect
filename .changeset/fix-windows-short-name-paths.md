---
"@confect/cli": patch
---

Fix `confect codegen` and `confect dev` when run on Windows from a path that uses 8.3 short names, such as `C:\Users\RUNNER~1\...` under `%TEMP%`. Previously `codegen` reported build errors at paths outside the project and `dev` ignored saved changes; file paths the CLI prints now show the project's full path.
