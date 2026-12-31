---
"@confect/cli": major
---

Make direct development and offline builds the defaults for `@confect/cli`.

### Breaking Changes

- `confect dev` now updates `confect/_generated/` and **pushes code and source maps on startup and edits**. Set `CONFECT_DEV_URL` and `CONFECT_DEV_KEY` for an existing development backend. Stop other writers first. Remove `--direct` from push commands.
- `confect codegen` writes Confect helpers and types only. It doesn't require `convex/` or generate Convex SDK declarations.
- `confect build` creates an offline artifact in `deployment.json` by default. Use `--out` to choose a new file in a private directory.

To keep generating helpers and Convex wrappers without pushing, update your scripts before running them:

**Before** (old scripts, do not run):

```sh
# confect codegen
# confect dev
```

**After:**

```sh
confect build --target convex
confect dev --target convex
```
