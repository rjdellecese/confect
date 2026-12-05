---
"@confect/cli": patch
---

Fix `confect dev` and `confect codegen` taking longer to report a file that fails to build the further down the project it sits. Previously the time grew with the number of files ahead of the broken one; now it is the same wherever the file sits. When one file fails to build and an earlier file has a different problem, the build error is now reported first.
