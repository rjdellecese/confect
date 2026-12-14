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

The app installs `component/convex` twice, as `left` and `right`. Each ledger
installs its own `archive/convex` child as `history`. The app also installs
`audit/`, a plain Convex component. Both test setup and the codegen script run
Confect codegen for the archive, then the ledger, then the app so each parent
can import its child's generated contract on a clean checkout.

Keep `staticApi` enabled, but derive the data models from the schemas.
Convex's static data model template imports `AnyDataModel` even for a closed
schema. In component directories it emits `.ts`, not `.d.ts`, so that unused
import fails the workspace's `noUnusedLocals` check.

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
