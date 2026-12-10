---
"@confect/server": patch
---

Fix `QueryStream` pagination over an index on a field that a document lacks when the field is named like an inherited JavaScript property, such as `constructor`, or lies under an array, bytes, or string value. Previously such a page could fail or a later page could skip documents; these fields now count as missing, matching Convex.
