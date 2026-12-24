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

## Generate Convex files

Follow the [quickstart](https://confect.dev/getting-started/quickstart) to install `@confect/cli` in your app. Upgrading? [Migrate your sources and generated files](https://confect.dev/concepts/packages#migrate-an-app-to-the-compiler) before your first build.

Run `pnpm exec confect build --target convex` (or `pnpm exec confect codegen`) to generate files once. To watch for edits, use `pnpm exec confect dev` on Node.js or `bunx --bun --no-install confect dev` on Bun. Both run `confect build --target convex --watch` locally. The startup message identifies the build runtime, not the Convex function runtime.

These commands generate files without deploying. Use the separate `convex` CLI to manage your SDK and deploy those files.

Alternatively, [build and deploy directly](https://confect.dev/concepts/packages#build-and-deploy-directly-with-the-cli) without the Convex CLI. `confect build --target bundle` saves server code and source maps offline. Use a directory only you and your deployment job can read, not a shared or public folder. Windows files inherit directory permissions.

Set `CONFECT_DEPLOY_URL` and `CONFECT_DEPLOY_KEY` together for an existing deployment. `confect deploy` uploads and commits the app from source or a trusted `--artifact` file. The optional `--url` checks the configured URL for an exact match; it never overrides it.
