# Deploy the Workpool example

Deploy directly with Confect to an **existing, disposable development
deployment**. This example replaces the deployed functions and registers a
job that clears the notes table, including when the job first runs.

Build the workspace with `pnpm build` at the repository root. Run the
following commands from `apps/example`. No build or frontend command
deploys the app or logs you in.

## Deploy directly

Give only the deployment process `CONFECT_DEPLOY_URL` (the deployment
origin) and `CONFECT_DEPLOY_KEY` (its deploy or admin key). Stop other
processes that push to that deployment. To build and push once:

```sh
pnpm deploy:direct
```

To push on startup and after edits **instead**, supply `CONFECT_DEV_URL`
and `CONFECT_DEV_KEY` to this process. Check the origin it prints:

```sh
pnpm dev:direct
```

These commands run `confect deploy` and `confect dev --direct` respectively.
Neither provisions a backend, starts Vite nor refreshes editor types. Don't
run `convex dev` against the same target. If a commit was interrupted, check
what went live before retrying.

To separate building from deployment, choose a **new file in a private
directory** outside the repository. Create the directory first. The first
command needs no credentials. Transfer the file
unchanged; it contains executable code and source maps. The second command
uses the one-time deployment credentials:

```sh
pnpm build:direct --out "$HOME/private/example.json"
pnpm deploy:direct --artifact "$HOME/private/example.json"
```

Edit `confect/app.ts` to change the Workpool mount. A server-only build of
this example needs neither generated tree nor the `convex/` directory. Keep
the package files, dependencies and shared TypeScript configuration. If you
add handwritten functions, configuration or local components under `convex/`,
include those in every build.

## Run the React client

Set `TEST_ENV_VAR` on the backend using the example setting in `.env.defaults`.
Give Vite the matching public `VITE_CONVEX_URL` (deployment origin) and
`VITE_CONVEX_SITE_URL` (HTTP actions origin). Never expose a key to Vite.
From a separate terminal:

```sh
pnpm dev
```

This starts Vite and the TypeScript watcher only. React imports the checked-in
`confect/_generated/refs` and `id` modules. After changing the API, refresh
the local files with `pnpm exec confect codegen`, or use `pnpm exec confect dev`
to watch them. Neither command pushes. `pnpm typecheck` checks the app and
the conventional Convex project.

Local generation also writes the conventional wrappers. Keep them with
`confect/_generated/.confect-outputs.json`. In `convex/convex.config.ts`,
`child0` is Workpool. `void child0` keeps its import visible to the Convex
CLI. It doesn't mount Workpool twice. Don't edit generated files.

Unlike direct deployment, local generation needs the real SDK because
`confect/workpool.ts` imports `internal` and the Convex function builders.
Restore `convex/_generated/` if missing, or
[bootstrap the SDK](https://confect.dev/concepts/packages#prepare-the-convex-sdk).
When the wrappers change the SDK's API, `pnpm convex-codegen` refreshes
those types for a configured Convex deployment and runs the Rust typechecker.
Convex codegen can upload code for analysis; check the selected target first.

## Alternative: develop with the Convex CLI

Stop direct pushes and any other watchers first. Confect's direct credentials
don't select a Convex CLI target. If you've already configured Convex, check
that it points to a disposable development deployment and skip setup.

Otherwise, run these commands in an interactive terminal. The first generates
local files. The second lets you configure Convex and **pushes once** to the
development deployment you select:

```sh
pnpm exec confect codegen
pnpm exec convex dev --once --typecheck=disable
```

After setup, run `pnpm dev:convex`. It generates local files, then runs
`confect dev` and `convex dev` together. Only Convex pushes. The combined
watcher can't prompt for a project and may start an anonymous local backend
if you haven't configured one.

For a new local backend, set the example environment in another terminal
while the watcher runs:

```sh
pnpm exec convex env set < .env.defaults
```

Run the client separately as above. For a one-time conventional release,
follow the [migration guide](https://confect.dev/guides/deployment).

## Check the result

Check `GET /health` on the HTTP actions origin. Call `workpool:enqueue`
with `{}`, pass the returned ID to `workpool:status` as `workId` and check
the logs for `Background work completed successfully`. For a reproducible
comparison including Alchemy, see the [local backend tests](../../tools/local-backend/README.md#compare-the-four-deployment-routes).
