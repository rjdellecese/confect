# Local Convex backend test support

`confect-local-backend` is a private workspace package shared by the JavaScript
client, Effect UI, and server integration suites. It owns backend startup and shutdown,
readiness checks, fixture codegen, and Vitest configuration. The tests stay in
`packages/<package>/test/local-backend/`.

Use Node 24, as pinned in the root `.node-version`. The fixture includes Node
actions that the local backend cannot deploy under Node 26.

From the repository root:

```sh
pnpm build
pnpm test:js:local-backend
pnpm test:ui:local-backend
pnpm test:server:local-backend
```

Run these suites sequentially: they use the same fixture deployment and ports
3210 and 3211. Stop the example backend before running them. The first run may
download a Convex backend binary. Each suite manages its own backend lifetime;
sharing this package does not share a running process between test invocations.

## Check the emitted project with the Convex CLI

On Linux with Node 24, `ip` and permission to run `unshare -rn`, pass an
absolute path to the local backend executable. The
[direct push example](#prove-the-direct-push-protocol) below shows how to
download and verify the pinned Linux x86-64 binary.

```sh
pnpm build
pnpm --filter confect-local-backend test:convex-cli /absolute/path/to/convex-local-backend
```

The test runs in a loopback-only network namespace with a fresh backend and
credentials for each ESM project. One project needs no generated Convex SDK.
The other checks the missing SDK diagnostic, then runs `convex codegen` before
compiling. For both, the pinned Convex CLI deploys the emitted files and
reports function paths, visibility and validators. The test checks the
deployed runtimes and invokes a nested query, an internal Node action and a
handwritten mutation with `convex run`.

The same checks run against `Deployment.buildAndPush` on a separate fresh
backend for each fixture. Only the official route writes files or generates
SDK bindings. Both use `convex function-spec` and `convex run` to check the
result.

## Compare the four deployment routes

On Linux, use the verified backend executable and prerequisites in the
[download instructions](#prove-the-direct-push-protocol). Keep both Node 24
and Bun on `PATH`: even when Bun builds the app, the local backend starts
Node to analyze and execute Node actions.

Run `pnpm build` at the repository root. In the download example below,
**replace the `test:direct-push` line inside the subshell** with these
three commands. The subshell deletes the executable when it exits.

```sh
pnpm --filter confect-local-backend test:routes "$dir/convex-local-backend"
pnpm --filter confect-local-backend test:cli-push "$dir/convex-local-backend"
pnpm --filter confect-local-backend test:cli-watch "$dir/convex-local-backend"
```

`test:routes` starts with a clean copy of the example's authored inputs, plus
a handwritten Convex module and a synthetic auth provider. On Node and then
Bun it uses four fresh backends, each with its own state and synthetic key:

1. Bootstrap the SDK with the pinned Convex CLI, generate wrappers, refresh
   the SDK and deploy with the Convex CLI. The Convex CLI runs on Node in
   both passes; the Confect build host changes.
2. Run `confect deploy` from source without the generated trees.
3. Build offline, remove the checkout and run `confect deploy --artifact`.
4. Build offline, remove the checkout and apply an in-memory Alchemy stack.

The reference is the deployed API (names, visibility, argument and return
validators), active schema and indexes, and cron definitions, not the emitted
JavaScript. Each route waits for the first successful scheduled cleanup
before inserting a note. It exercises HTTP, nested public and internal calls, a
Node action, input, return and schema failures, a mapped exception, a native
index lookup and Workpool's success callback. It checks both the Workpool
mount and its nested worker. Auth checks cover provider registration,
anonymous access and a synthetic identity supplied by the admin API, not an
external issuer or JWT verification. The pinned system queries are test
probes, not part of the Confect deployment API.

These tests use workspace builds. The separate installed-consumer jobs
check package resolution, declarations and CLI launchers; they don't verify
other backend versions, hosted deployments or a Windows backend.

## Prove the direct push protocol

Run this opt-in experiment on Linux with Node 24, writable `/dev/shm` and
permission to run `unshare -rn` (user and network namespaces). It doesn't
require a Confect build, generated files, a deployment or a login.

```sh
pnpm --filter confect-local-backend test:direct-push --offline
```

The offline check runs Convex 1.51.2 with a fake key in a network namespace.
It checks the module runtimes and component dependencies, then verifies that
the CLI rejects a Node action in a child. The hidden capture flags are only a
test reference. The request lives briefly in a private tmpfs directory and
is unlinked before decoding. No request snapshot is checked in.

To also test deployment, stop other users of ports 3210 and 3211 and pass
the **executable path**, not a URL. For example, from the repository root
on Linux x86-64:

```sh
(
  set -eu
  dir=$(mktemp -d)
  trap 'rm -rf "$dir"' EXIT
  release=precompiled-2026-12-17-eff3605
  asset=convex-local-backend-x86_64-unknown-linux-gnu.zip
  curl -fsSL "https://github.com/convex/convex-backend/releases/download/$release/$asset" -o "$dir/backend.zip"
  echo "2fb1098b713d15a92e5a3570392149855d7a9a6999efb9675cb364e5c45ef4b0  $dir/backend.zip" | sha256sum -c -
  unzip -q "$dir/backend.zip" -d "$dir"
  pnpm --filter confect-local-backend test:direct-push "$dir/convex-local-backend"
)
```

This repeats the offline check, then starts a disposable loopback backend
with fresh credentials. It deliberately bypasses `serverLayer`: that layer
starts a `convex dev` writer. Only Distilled pushes here. `evaluateSchema`
predicts index changes; `evaluatePush` uploads code for analysis without
committing it. The check verifies that the deployment still has no modules
after evaluation and schema wait, then finishes the push and calls the
isolate query, child query and root Node action.

The proof bundles the example's `confect/workpool.ts` with virtual runtime
bindings from `convex/server`, without either application's `_generated`
tree. It enqueues work and checks both status and the successful completion
callback. The reference CLI still packages the child, Workpool and its nested
batch worker. This does not generate SDK declarations, package the complete
example independently or add a deployment command to Confect.

### Direct project build and Workpool invocation

Run `pnpm build` first. To verify Confect's own bundler instead of capturing
the CLI's request, replace the `test:direct-push` invocation in the Linux
download example with:

```sh
pnpm --filter confect-local-backend test:example-push "$dir/convex-local-backend"
```

The test uses Node and Bun in sequence, with only loopback networking and
fresh synthetic credentials. Each host builds a clean copy of the example,
including Workpool and its nested batch worker. After removing that copy,
the test evaluates the saved artifact, checks that no modules went live,
then commits it through `@confect/deploy`. A handwritten query checks
that writing to a renamed local mount doesn't change the other instance.
The test also calls the example's isolate query and Node action and waits
for Workpool's success callback, not just terminal status.

### Check the direct CLI

After `pnpm build`, use the same Linux prerequisites and verified backend
executable as above:

```sh
pnpm --filter confect-local-backend test:cli-push "$dir/convex-local-backend"
```

On Node and Bun, the built `confect` executable saves an artifact offline,
then deploys the standalone example from source without a Convex functions
directory. The test removes that checkout and starts a second backend with
new credentials. From an empty directory it checks rejection of the previous
key, then commits the saved artifact with the correct key. On both routes,
the CLI must reject a missing environment or mismatched `--url` without
changing the backend. It then commits with the environment pair alone and
again with a matching `--url`. Both commits must report the offline digest.
The test checks the Workpool success callback on each backend.

### Check the direct watcher

With the same prerequisites and verified executable, run this test separately
from the other backend suites:

```sh
pnpm --filter confect-local-backend test:cli-watch "$dir/convex-local-backend"
```

On Node and Bun, a loopback proxy holds real commit replies while the test
edits a dependency. The test invokes a query to check the deployed revision,
exercises Workpool, breaks and repairs a source file, drops a successful
commit reply and checks for a clean stop instead of a replay. After checking
the live revision, it restarts the watcher and interrupts it during a commit.
The proxy checks the request order without recording bodies. The test also
checks that `confect dev` writes local Confect helpers but no wrappers,
functions directory or child SDK.

## Use the harness

Add `confect-local-backend` as a workspace devDependency. A package's
`vitest.local-backend.config.ts` supplies its root, name, and the workspace's
base configuration:

```ts
import { defineLocalBackendConfig } from "confect-local-backend/vitest";
import sharedConfig from "../../vitest.shared";

export default defineLocalBackendConfig({
  base: sharedConfig,
  root: import.meta.dirname,
  name: "@confect/js",
});
```

Tests import the scoped backend from `confect-local-backend/LocalBackend` and,
when needed, generated function refs from `confect-local-backend/refs`.
The backend layer provides a Convex HTTP client for accessing the deployment,
along with the backend's URL, site URL, and admin key, and the fixture
project's directory. The client suites use the URL to construct the public HTTP
and WebSocket client layers.

## Maintain the fixtures

The shared Convex application lives in `fixtures/`. Its own private workspace
package declares the CLI and backend dependencies. Keeping those dependencies
separate from the harness avoids a workspace cycle through `@confect/server`.

After changing fixture functions, regenerate the checked-in outputs:

```sh
pnpm codegen:local-backend
```

Test global setup regenerates fixtures, starts the backend once per Vitest
invocation, and stops it after the last file. Each file gets a fresh HTTP
client so credentials don't cross file boundaries. The explicit codegen
command also regenerates Convex's API declarations. CI checks both the shared
fixture output and the server's separate mock-backend fixture output.

`setupForFixture` is also exported for the server's mock-backend setup. It runs
the repository CLI shim, which requires a prior build, without giving the
harness a dependency on the CLI package.
