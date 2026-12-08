---
"@confect/cli": patch
---

Print build errors once for every save in `confect dev` that leaves the build broken. Previously the first save that broke the build printed the error twice: once right away and again about a second later. A later save that kept the same error printed it only after that second. Now every such save prints the errors once, as soon as they are found. Build warnings now print on every save that rebuilds, rather than only when they change.
