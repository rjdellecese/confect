---
"@confect/cli": patch
---

Fix `confect codegen` and `confect dev` building every file on its own, and running out of memory in large workspace-linked projects, when `NODE_OPTIONS` sets `--conditions` or `--no-addons`, or when a folder under `confect/` has its own `tsconfig.json`. These projects now build like any other: files under the same `tsconfig.json` are built together, each under its own `tsconfig.json`, and packages resolve with the conditions from `NODE_OPTIONS`. Generated files are unchanged.
