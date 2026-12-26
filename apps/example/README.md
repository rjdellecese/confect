# Run the Workpool example

Build the workspace with `pnpm build` at the repository root. Run the
remaining commands from `apps/example`. Use an empty development deployment:
the example registers a cron job that clears the notes table.

## Develop with the Convex CLI

```sh
pnpm exec confect codegen
pnpm typecheck
pnpm dev
```

`pnpm dev` starts Vite, the TypeScript checker, the generation watcher and
`convex dev`. Only `convex dev` pushes. Once the local backend is running,
initialize its example settings from another terminal in this directory:

```sh
pnpm exec convex env set < .env.defaults
```

Edit `confect/app.ts` to change the Workpool mount. Confect generates
`convex/convex.config.ts` along with the wrappers. Don't edit them or
separate them from `confect/_generated/.confect-outputs.json`.
`confect/workpool.ts` imports Convex SDK values. If the checked-in
`convex/_generated/` tree is missing, [bootstrap the SDK](https://confect.dev/concepts/packages#prepare-the-convex-sdk)
before running Confect codegen.

## Deploy without the Convex CLI

Stop `pnpm dev` first. Direct deployment requires a **separately running**
backend. It doesn't run Vite or generate editor types. This example can
build from `confect/` without either generated tree or `convex/` because
`convex/` contains only generated files. If you add handwritten modules,
configuration or local components, include them in every build.

To build offline, choose a new file in a private directory:

```sh
pnpm exec confect build --target bundle --out /private/example.json
```

Supply `CONFECT_DEPLOY_URL` and `CONFECT_DEPLOY_KEY` privately. Choose either
`pnpm exec confect deploy` to build and push from source or
`pnpm exec confect deploy --artifact /private/example.json` to push that
exact build. For continuous development, use `pnpm exec confect dev --direct`
with `CONFECT_DEV_URL` and `CONFECT_DEV_KEY` instead. Check the printed
origin. Use only one deployment writer at a time.

Check `GET /health` on the site's HTTP origin. Call `workpool:enqueue`
with `{}`, pass the returned ID to `workpool:status` as `workId` and check
the logs for `Background work completed successfully`. For a reproducible
comparison including Alchemy, see the [local backend tests](../../tools/local-backend/README.md#compare-the-four-deployment-routes).
