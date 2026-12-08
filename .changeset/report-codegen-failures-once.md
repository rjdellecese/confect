---
"@confect/cli": patch
---

Report a failed `confect codegen` once. Previously, after printing a build, validation, or evaluation error, the command also logged the same failure as an internal error with a stack trace; it now prints only the formatted error. A file system failure in `confect codegen` or `confect dev`, such as a generated file that cannot be written, now prints as one line naming the operation and path instead of a stack trace, and other unexpected failures print without the runtime's timestamped log header. Exit codes are unchanged.
