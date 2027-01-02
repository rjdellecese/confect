# Local Convex backend test support

`confect-local-backend` is a private workspace package shared by the JavaScript
client, Effect UI, and server integration suites. It owns backend startup and shutdown,
readiness checks, and fixture codegen. The tests stay in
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

Add `confect-local-backend` as a workspace devDependency and register the
package in the root `etest.local-backend.config.ts`. To run one file, pass
its name to `etest`:

```sh
pnpm etest --config etest.local-backend.config.ts --project @confect/js HttpClient.test.ts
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

The etest host regenerates fixtures and starts the backend when it builds
the loader layer. It runs one file at a time in a fresh worker and stops the
backend when the run ends. Each suite uses `shared: LocalBackend.layer` for
a fresh HTTP client so credentials don't cross file boundaries. Use `layer`
for services that must be rebuilt for each test. The explicit codegen
command also regenerates Convex's API declarations. CI checks both the shared
fixture output and the server's separate mock-backend fixture output.

`setupForFixture` is also exported for the server's mock-backend setup. It runs
the repository CLI shim, which requires a prior build, without giving the
harness a dependency on the CLI package.
