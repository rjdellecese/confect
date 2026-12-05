---
"@confect/cli": patch
---

Fix `confect dev` and `confect codegen` taking longer to report a file that fails to build the further down the project it sits. Previously a failure in the last of 150 groups took about five times as long to report as one in the first; now both take the same time. When one file fails to build and an earlier file has a different problem, the build error is now reported first.
