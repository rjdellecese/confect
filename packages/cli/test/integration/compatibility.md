# CLI compatibility ledger

Run from the repository root with Node.js 24+, pnpm and Bun installed:

```sh
pnpm build
pnpm exec vitest run --project @confect/cli --project @confect/compiler
pnpm check:pack-contents
pnpm check:consumers --profile react --lane baseline --manager npm
pnpm check:consumers --profile ui --lane fresh --manager pnpm
```

The CLI tests exercise the executable, not a JavaScript API. Keep both the
installed `confect` bin and `node packages/cli/bin/confect.mjs` working. The
latter is used by the local backend harness. The two example consumer lanes
exercise actual package contents and public declaration emit; CI also runs
the other package manager, profile and dependency combinations.

## Binary contracts

- `codegen` writes Confect helpers without requiring a functions directory. `build --target convex` also writes wrappers. `build --target convex --watch` and `dev --target convex` generate both and watch. All four are local: no Convex CLI, credentials, backend or network push. The black-box consumer uses a loopback target to detect unexpected connections.
- `--help` describes these commands and the two local hosts. `--version` reports the CLI version. Generation reports the running host and version once on stdout **after** any handoff, not on every rebuild or in machine-readable output. Warnings and errors go to stderr. Merely installing Bun must not change Node-only npm or pnpm workflows.
- `Generated files are up-to-date` signals success even when there are no content changes. A failed one-time build exits nonzero without that signal. A failed watch batch reports the diagnostic and keeps watching. A valid save can recover in the same process.
- Explicit conventional generation and conventional watch startup or recovery notify Convex via `schema.ts` mtime. Ordinary saves leave an unchanged schema alone. This notification is separate from `ConvexModules.write`, which skips identical files.
- `build` (default `--target bundle`) creates a new artifact offline. On Windows the destination directory must already be private. `deploy` commits a complete source build; `--artifact` skips project discovery and compilation. Both routes require `CONFECT_DEPLOY_URL` and `CONFECT_DEPLOY_KEY`. The optional `--url` checks for an exact match without overriding the target. A mismatch, bad input or failure never selects another route. See [direct command tests](deployment.test.ts) and the [isolated CLI push](../../../../tools/local-backend/README.md#check-the-direct-cli).
- `dev` requires `CONFECT_DEV_URL` and `CONFECT_DEV_KEY`. It checks an optional `--url`, prints the validated origin, updates Confect helpers from the checked build and runs one push at a time. Helper conflicts prevent upload. It watches declarations and local bundle inputs, recovers on the next edit and stops on an unknown commit outcome. See the [isolated watcher test](../../../../tools/local-backend/README.md#check-the-direct-watcher) for edits during a commit, shutdown and lost responses.

## Intentional changes

See the [app migration guide](../../../../apps/docs/concepts/packages.mdx#migrate-an-app-to-the-compiler). These apply to **all** generation commands; the short spellings don't select an older loader.

- The owning app declares `"type": "module"`. Convert local CommonJS to ESM. Diagnose common forms such as direct `require()` calls and `module.exports`, not every possible indirect use. Installed packages retain native interop. Keep runtime enums and constructor parameter properties working on both hosts.
- Use one app-root `tsconfig.json` with optional inherited settings. Import neighboring workspace packages by name through runnable ESM `exports`, not aliases into their source. Restart watchers on TypeScript configuration, package resolution or dependency installation changes. Polling can't observe a restore that preserves all monitored metadata.
- Require static declaration imports, a direct sibling Spec value import in each Impl, direct relative imports of generated helpers and literal lazy handler imports. Check both branches without invoking the handler. Erase type-only edges; reject transitive server values from client code.
- For conventional generation, Workpool's imports of `../convex/_generated/api` and `../convex/_generated/server` require a real SDK. With neither tree, expect a diagnostic locating the missing import, not an exhaustive list of failures, invented bindings, partial deployment output or readiness. Restore the matching SDK and retry. `codegen` and direct builds supply these runtime bindings in memory. TypeScript still needs the real declarations.
- Preserve the ownership manifest and exact LF bytes with checked-in output. Never adopt unmanaged files, even byte-identical ones. Unlike the previous one-shot behavior, remove unchanged stale optional wrappers such as `crons.ts` across fresh processes. Preserve edited files, handwritten modules, configuration, nested components and the Convex-owned SDK.

## Replacement coverage

The first column groups the earlier suites by observable behavior. CLI tests
are in [this directory](./). Compiler suites are relative to
[`packages/compiler/test`](../../../compiler/test). The subprocess fixtures
`runtime.ts`, `bootstrap.ts`, `render.ts`, `write.ts` and `watch.ts` live in
its `integration/` directory.

| Earlier contract                                                                                          | Replacement checks                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ProjectRoot, ConfectDirectory, ConvexDirectory, aliasedRoot, utils                                        | Compiler `Project.test.ts` and CLI `generation.test.ts`: nearest package, default and configured functions roots, nested and linked launches, Windows path handling, malformed config and missing directories.                                                                                                                                                                               |
| EntryPoint, RelativeModulePath, GroupPath, SpecModulePath, ImplModulePath, TableModulePath, FunctionPaths | Compiler `Source.test.ts`, `Project.test.ts` and `integration/ConvexModules.test.ts`: recursive pairs, implicit parents, table uniqueness, optional entries, middleware and generated exclusions, reserved paths, collisions and escapes.                                                                                                                                                    |
| Bundler, PackageSelfReference, TypeScriptConfig                                                           | Compiler `integration/Evaluation.test.ts`, `runtime.ts`, `bootstrap.ts` and `integration/ConfectApp.test.ts`: inherited aliases, package conditions, linked exports, self-references, module identity, import locations, TypeScript transforms and migration errors.                                                                                                                         |
| LeafModule, GenerationSnapshot, SnapshotError, PathInUseError, codegen                                    | Compiler `integration/ConfectApp.test.ts` and `integration/ConvexModules.test.ts`, CLI `consumer.test.ts` and `generation.test.ts`: client/server graph, sibling and registration validation, middleware options, special keys, refs collisions, clean bootstrap, SDK diagnostics, ownership and stale removal.                                                                              |
| ConvexConfig, DocName, SpecAssemblyNode, templates                                                        | Compiler `bootstrap.ts` and `integration/ConfectApp.test.ts`, CLI `consumer.test.ts` and `scale.test.ts`: component mounts, branded IDs, document aliases, refs, errors, visibility, service tags, builders and the Workpool mutation. Check 600 roots, 300 siblings and 100 deep leaves under both optional-property modes.                                                                 |
| FunctionModule, RootDependencies, importIsolation                                                         | Compiler `render.ts` and `integration/ConvexModules.test.ts`, CLI `entrypoints.test.ts`: real imports and bundles, per-group layers and runtimes, native identity, context reuse, lazy schemas, browser isolation and optional deployment entries.                                                                                                                                           |
| BuildError, CodegenError, log, Evaluation                                                                 | CLI `consumer.test.ts`, `generation.test.ts` and `launcher.test.ts`, compiler `integration/Evaluation.test.ts` and `watch.ts`: source diagnostics, exit status, actual host, shebang handoff, termination and interruption of stalled evaluation.                                                                                                                                            |
| SyncState, WatchBuild, WatchGraph, WatchTopology, Watcher, dev and watch recovery                         | Compiler `watch.ts`, `write.ts` and `integration/ConvexModules.test.ts`, CLI `consumer.test.ts` and `generation.test.ts`: edit races, atomic replacement, transitive repair, conflict recovery, helper updates while Impls fail, deferred deletions, readiness and schema notifications. Compare against fresh output and measure unrelated evaluations with one and eight unrelated groups. |
| EffectCallbacks, EffectHelpers, EffectTracing                                                             | Compiler type and integration tests plus the [installed consumer](../../../../scripts/consumerFixture.ts): public result and error types, requirements, lazy execution, interruption and scoped resource cleanup. No CLI library entry point.                                                                                                                                                |

Preserve public paths, exports, inferred types, diagnostics, runtime effects
and resource bounds. Don't snapshot private helper signatures, span trees,
worker messages, cache layouts, compiler object counts or template formatting.
Use the [mock backend declarations](../../../server/test/mock-backend/declarationEmit.test.ts)
and example typechecks to catch actual generated API regressions.

## Deployment parity is a separate check

The [isolated official CLI check](../../../../tools/local-backend/README.md#check-the-emitted-project-with-the-convex-cli)
compares conventional projects with and without a runtime SDK dependency.
Run the server, JS and UI local suites sequentially; they share ports.
The existing harness starts `convex dev`, so passing it doesn't prove a direct
push. Never use a second deployment path to repair a failed run.

The [four-route check](../../../../tools/local-backend/README.md#compare-the-four-deployment-routes)
compares the deployed example on separate backends, including a saved
artifact and an Alchemy apply after removing the build checkout. Use the
[migration and fallback guide](../../../../apps/docs/guides/deployment.mdx)
to switch writers deliberately.
