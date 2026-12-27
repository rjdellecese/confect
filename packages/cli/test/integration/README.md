# CLI integration tests

Build the packages first. The tests launch the actual `confect` executable, not a source alias. Run these commands from the repository root:

```sh
pnpm build
pnpm exec vitest run --project @confect/cli test/integration
```

The tests use disposable applications and local dependencies. They don't require a Convex deployment or credentials. Rebuild after changing the CLI or compiler. See the [compatibility ledger](compatibility.md) for the public contracts and intentional migration diagnostics.

## Where to add a regression

| Suite                 | What it checks                                                                                                                                                                                                                                   |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `consumer.test.ts`    | Bootstrap, custom functions roots, the typed example and its SDK prerequisite, ownership of generated files, explicit generation notifications, and local-only `codegen` and `dev`.                                                              |
| `deployment.test.ts`  | Offline bundles, target checks, direct watch recovery on Node.js and Bun, and redacted failures against a loopback server.                                                                                                                       |
| `generation.test.ts`  | Nested launches through a directory link and Windows short paths, inherited TypeScript aliases and config cycles, migration errors, context reuse warnings, and `build --target convex --watch` recovery.                                        |
| `entrypoints.test.ts` | Vite builds of the browser client, isolated function groups, Node actions, table registry and deployment schema. Each bundle runs in a fresh Node process. Runtime probes count schema reads; the module list identifies which app code shipped. |
| `launcher.test.ts`    | Runtime selection, process termination and exit status.                                                                                                                                                                                          |
| `scale.test.ts`       | Consumer declaration size and type precision for 600 roots, 300 siblings and 100 nested leaves in both optional-property modes.                                                                                                                  |

Use `BinaryConsumer.make` for a small application with the example's installed dependencies. The fixture puts an ESM app inside a non-ESM workspace and gives the app a path containing spaces. Effect scopes own temporary directories and child processes.

When testing a watcher, gate edits on the **next** diagnostic, `Generated files are up-to-date` or `Committed artifact` report. Check the files immediately at readiness, even when the edit should leave their bytes unchanged. Only use a quiet interval to check for an unwanted extra rebuild. Restart the watcher after changing TypeScript or package resolution settings. Use the [direct watcher harness](../../../../tools/local-backend/README.md#check-the-direct-watcher) for real commits.

Use the [compiler integration suites](../../../compiler/test/integration) for module validation and rendering, file ownership, and detailed watch behavior on Node and Bun. In particular, `watch.ts` covers edits during evaluation, interruption, incremental work with one and eight unrelated groups, and comparison against fresh generation. Run those tests separately:

```sh
pnpm exec vitest run --project @confect/compiler test/integration
```
