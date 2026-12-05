---
"@confect/cli": patch
---

Fix `confect dev` and `confect codegen` taking longer to report a build error in a file that other files import, such as a middleware or helper module. Previously the time grew with the number of files ahead of the first one that imports the broken file; now it is the same wherever that file sits. The error printed is unchanged.
