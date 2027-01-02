# CLI integration tests

Run `pnpm build` before `pnpm etest --project @confect/cli test/integration`. The tests use disposable consumers with real files and installed workspace package distributions.

The dev scenarios are split into independent suites so etest can schedule them across workers:

- `devConfiguration.test.ts` covers startup bootstrapping.
- `devIncremental.test.ts` covers dependency discovery, targeted updates, and edits received during validation.
- `devRecovery.test.ts` covers invalid or missing inputs and watcher reconciliation during recovery.
- `devOutputs.test.ts` covers generated-output invalidation, ownership, and removal.

`devConfiguration.test.ts` launches the built `bin/confect.mjs` against clean and previously generated consumers, and gates an incremental edit on its evaluation inside the worker. `devRecovery.test.ts` checks both a nonzero codegen exit and a running dev process that reports an invalid implementation and recovers after repair. The two blocked-validation cases in `devIncremental.test.ts` also use the built CLI: if a test stops before releasing its filesystem gate, teardown terminates the evaluator that owns the watcher. `importIsolation.test.ts` runs the binary before bundling and importing the generated Convex modules.

The watcher behavior tests use `InProcessDev.ts` to run the dev command, filesystem watcher, and esbuild against the same consumer layout. The Vite plugin in `../aliases.ts` redirects the dev command's evaluation import to `InProcessEvaluation.ts`. This replaces the worker transport but calls the same generation, declaration-update, and validation functions as the worker. Each consumer has its own output queue and evaluation probes, so independent tests can overlap their waits for filesystem events. `../Evaluation.test.ts` imports the real evaluator to cover worker IPC, interruption, and disposal.

Each consumer is a directory in the operating system's temporary directory, outside the repository, with its own package and TypeScript configuration. A run that is killed before its scopes close therefore leaves nothing that the repository's typecheck or `git add` would pick up. Each suite shares `Project.layer`, which uses `Installation.ts` to build one read-only `node_modules`: the built `@confect/core` and `@confect/server`, plus links to the workspace's `effect` and `convex`. `Project.link` points each consumer's `node_modules` at it. Their physical paths remain inside `node_modules`, so the compiler treats them as installed dependencies.

`../codegen.test.ts` separately verifies fresh-output parity with workspace-linked dependencies, by linking a consumer's `node_modules` to the CLI package's own, including the distinction between external installed libraries and bundled workspace libraries. Packed-consumer checks remain responsible for validating complete npm/pnpm installations. Tests clean up consumers and child processes through Effect scopes. Output gates coordinate edits and assertions. Once a watcher is running, replace and delete its inputs with `Project.rename` and `Project.remove`: Windows refuses both while esbuild's watch mode has the file open, and the helpers retry that refusal the way an editor does. The bounded quiet-window check intentionally uses real time to detect watcher self-trigger loops.

Integration suites use `TestServices.live` so timeouts and retries advance while tests wait for filesystem events and child processes. Tests that replace esbuild or bundler functions run sequentially within their file. Each replacement lasts only for its Effect scope.

## Running the full CLI suite

After `pnpm build`, run the typecheck and runtime tests separately:

```sh
pnpm --filter @confect/cli typecheck
pnpm --filter @confect/cli test
```

Use `pnpm etest --project @confect/cli --report run.json` to save a report. To rerun only the failures, use `pnpm etest --rerun run.json`.

## Compilation and evaluation ownership

One-shot codegen builds and evaluates modules in its command process. Development mode uses a separate dependency watcher and a disposable full-job evaluation worker. The watcher and evaluator compile independently; there is no shared compiler-session or artifact-revision protocol.

Configuration-restart and entry-profile tests specific to the removed compiler are excluded from this baseline. Package self-reference and configuration-resolution fixes from 10.3.2 require separate decisions before reimplementation.

## Performance regressions for issue #771

The impl-only edit cases count module evaluations instead of asserting a machine-dependent duration. They require the edited impl to be evaluated, but no unrelated impls. The fixture first recovers from an invalid table so it also exercises the transition from a failed initial sync to incremental validation.

The readiness cases also cover edits received during validation. After full codegen writes generated files, the watcher joins any in-flight build and then performs a fresh rebuild before reporting success. This prevents a subsequent edit from being absorbed into an older dependency snapshot; queued user changes must remain pending rather than being discarded as generated-file echoes.

Startup takes the first watcher snapshot before initial codegen. The source-level startup tests edit a dependency at the first build's `onStart` boundary and check the generated exports at the first readiness message, covering dependencies both inside and outside `confect/`. Watcher tests also remove auth, HTTP, and cron sources while an impl is invalid, then verify that recovery removes their generated outputs without deleting manually managed optional files.

Companion tests in `../dev.test.ts` count real esbuild contexts after all fixture modules appear in the watched graphs. Both one-group and eight-group fixtures have a budget of four contexts, allowing a small fixed set of shared graphs rather than one graph per entry point. `../codegen.test.ts` checks that a codegen pass does not request a second standalone bundle of an already validated spec.

Run the regression suites after `pnpm build`. Add `--name` with a label substring to select a specific case:

```sh
pnpm etest --project @confect/cli test/codegen.test.ts test/dev.test.ts test/integration/dev
pnpm etest --project @confect/cli test/dev.test.ts --name 'reconciles a startup edit'
```
