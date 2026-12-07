---
"@confect/cli": patch
---

Report a failed `confect codegen` once. Previously, after printing a build, validation, or evaluation error, the command also logged the same failure as an internal error with a stack trace; it now prints only the formatted error. Unexpected failures, such as a file `confect codegen` cannot write, now print without the runtime's timestamped log header. Exit codes are unchanged.
