---
"@confect/core": patch
"@confect/foldkit": patch
"@confect/react": patch
"@confect/server": patch
---

Stop listing methods when a `for...in` loop walks a function spec, group spec, cron job, cron window, `CronJobs` collection, `QueryResult`, or `PaginatedQueryResult`. Methods such as `.middleware()`, `.addFunction()`, `.add()`, and `.pipe()` are no longer enumerable, so the loop visits only the value's own data fields.

`Object.keys`, object spread, and the methods themselves are unchanged. `console.log` now prints these values with a class name instead of as plain objects.
