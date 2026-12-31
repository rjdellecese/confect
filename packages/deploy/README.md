# Confect 🧁

Confect is a framework that deeply integrates Effect with Convex. It's more than just Effect bindings! Confect allows you to:

- Define your Convex database schema using Effect schemas.
- Write Convex function args and returns validators using Effect's schema library.
- Use Confect functions to automatically decode and encode your data according to your Effect schema definitions for end-to-end rich types, from client to function to database (and back).
- Add reusable, type-safe middleware to function groups or individual functions to provide Effect services and run logic around handlers.
- Declare typed errors on functions and middleware using Effect schemas, then handle the decoded errors at every call site.
- Use Effect's native HTTP API modules to define your HTTP API.
- Access Convex platform capabilities via Effect services.

Want to learn more? Read the [docs](https://confect.dev)!

## Deploy with Confect

Follow the [quickstart](https://confect.dev/getting-started/quickstart) to install `@confect/cli` in your app. Upgrading? [Migrate your sources and generated files](https://confect.dev/concepts/packages#migrate-an-app-to-the-compiler) before your first build.

`pnpm exec confect build` saves an offline deployment artifact. `pnpm exec confect deploy` pushes once to an existing target using `CONFECT_DEPLOY_URL` and `CONFECT_DEPLOY_KEY`.

`pnpm exec confect dev` updates Confect helpers and **pushes on startup and edits**. Use `CONFECT_DEV_URL` and `CONFECT_DEV_KEY` for a development backend only. Stop other writers first. For local generation without deploying, use `pnpm exec confect codegen` for helpers or `pnpm exec confect build --target convex` for helpers and wrappers. See the [CLI commands](https://confect.dev/concepts/packages#generate-files-with-the-cli).
