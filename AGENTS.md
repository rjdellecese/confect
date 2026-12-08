# Capy repository instructions

- Never read `.env.local` files.
- Treat library inputs as immutable by convention. Do not defensively copy or freeze them to guard against caller mutation; library operations must also preserve their inputs.
- Keep a functional core and an imperative shell. Return named, tagged errors with structured payloads from fallible core operations (for example, in `Result`); let boundary code decide whether to fail, die, or throw. Do not use generic `Error` values for modeled failures.
- Give a value its brand, shared methods, and type-only fields through a class prototype named `<Module>Proto` (for example, `GroupSpecProto`), and build it with that class's constructor or `Object.assign(new <Module>Proto(), fields)`. Do not use `Object.create`, whose `any` result goes unchecked. Qualify the name because it appears in debug output.
- Make a Confect tagged error class nominal with a runtime marker, not a type-only brand. Declare a module-private `<Class>TypeId` string of the form `"~@confect/<package>/<Module>/<Class>"`, a `readonly [<Class>TypeId] = <Class>TypeId` member, and a `static is` guard that checks the marker with `Predicate.hasProperty`. Recognize Confect errors with that guard rather than `instanceof`, and never change a published type ID. Application-style errors in tests, fixtures, scripts, and examples need neither a marker nor a brand.
- Document stream-query APIs through `QueryStream`. Other `QueryStream*` modules are internal and undocumented; explain their concepts only when useful to readers.
- Do not inspect dependency source in `node_modules`, `.pnpm-store`, or `.pnpm`. Run `pnpm opensrc path <package-name>` and inspect the returned source path instead. Cached package versions are listed in `~/.opensrc/sources.json`.
- After editing a file type supported by Oxfmt, run `pnpm oxfmt --write <file>` on the edited file.
- After editing JavaScript or TypeScript, run `pnpm oxlint --fix <file>` on the edited file and report any remaining diagnostics.
- Read `REVIEW.md` when reviewing changes; its schema laziness, bundle isolation, and builder purity invariants also apply during implementation.

## Agent configuration

`AGENTS.md` is the canonical repository guidance. Keep reusable workflows in
`.agents/skills/<name>/SKILL.md`; invoke them by skill name in Capy rather than
maintaining separate agent-specific commands or copies of the instructions.
Use the project's pull request creation tool for new PRs so checks and review
feedback return to the originating thread. Never merge without an explicit
request from the user.

Capy Setup, Automations, and MCP registrations live in the Capy project.
Do not configure tool hooks; follow the formatting, linting, and read-safety
instructions above directly.

# Repo Overview

Confect is a library that integrates Effect with the Convex backend platform. It is a pnpm monorepo. The published packages' `engines.node` field sets the minimum Node version, `.node-version` pins the Node version used for development and CI, and the root `packageManager` field pins pnpm.

## Package Dependency Graph

- `@confect/core` - Shared specs, schemas, and types (no workspace deps)
- `@confect/server` - Backend bindings to Convex (depends on core)
- `@confect/js` - Runtime-agnostic JavaScript client (depends on core)
- `@confect/platform` - Effect clients for the Convex management and deployment APIs (no workspace deps)
- `@confect/react` - Client-side React hooks (depends on core)
- `@confect/alchemy` - Alchemy resources for Convex infrastructure and application deployments, and Alchemy bindings for Confect functions (depends on platform; the only package that may depend on Alchemy)
- `@confect/cli` - CLI tooling for codegen and dev-mode watching (depends on core, server)
- `@confect/test` - Testing utilities via convex-test (depends on core, server)

## Apps

- `apps/example` - Vite + React example app demonstrating Confect usage
- `apps/docs` - Documentation site powered by Mintlify

## Public API documentation

Follow the [local JSDoc skill](.agents/skills/jsdocs/SKILL.md) for public API documentation. It adapts [Effect’s JSDoc skill at `9a91b192`](https://github.com/Effect-TS/effect/tree/9a91b1926a5fbfaffd302a7a41a94d4d53a1154e/.agents/skills/jsdocs) under its [MIT license](.agents/skills/jsdocs/LICENSE).

## Tools

- `tools/bench-harness` - Private package that runs `@ark/attest` type benchmarks on tsrs; see its README
- `tools/local-backend` - Private shared Convex backend harness, fixtures, and Vitest configuration for client, server, and Alchemy integration tests; see its README

## TypeScript

The workspace uses the Rust TypeScript compiler, `tsrs`. The root `prepare` script patches its installed binary with `@effect/tsgo`'s build, so workspace scripts, Vitest's `checker: "tsrs"`, and the native type-benchmark harness all use the Effect-enabled compiler. Run `pnpm prepare` if you install with lifecycle scripts disabled. Tests and isolated consumer checks can also launch it directly through `effect-tsgo tsrs`. Zed launches that proxy with `--lsp --stdio`; open the repository root and make the pinned Bun available on its PATH. Bun avoids the proxy's Node `execve` path leaving LSP stdin nonblocking. Compiler Effect diagnostics stay disabled to avoid duplicates; Oxlint owns them through the `effecttsgo` plugin in `oxlint.config.ts`.

Vite+ and standalone Oxlint share `oxlint.config.ts`, which extends Cloudflare's preset and Effect's recommended rules. Confect allows namespace imports for its module-oriented APIs and checks `*.spec.ts` as application code, not as tests. It also allows an empty interface that extends a single type, which Confect uses to name erased instantiations such as `GroupSpec.AnyWithProps`. It turns `typescript/no-explicit-any` off; the rule below replaces it. It also turns `typescript/no-unsafe-type-assertion` off, and turns `quality/no-chained-type-assertions` off in `*.bench.ts`, whose operands cast through `unknown`.

Fix lint findings rather than recording a suppression baseline. Keep rules enabled. If a finding cannot be fixed without breaking a public contract, regressing measured performance, or changing the type a benchmark measures, limit the exception to that site and document the reason there.

Write `any` where a type position must accept every instantiation: a type parameter's constraint, a type argument that erases a parameter (`Schema.Codec<any, any>`), or the checked side of a conditional type. Do not substitute `unknown` or `never` there or spell `any` another way; a substitute can change inference and raise instantiation counts. Do not write `any` on a value: a parameter, property, variable, return type, or assertion takes `unknown` or a real type. The other `typescript/no-unsafe-*` rules stay on and report `any` that reaches a value; when a type-position `any` makes one fire, use `unknown` at that position. Document a public type that projects `any` to its callers.

Lint runs through `effect-tsgo --tsrs-lint vp lint` (or `vp check`) so type-aware rules also use Rust. `pnpm oxlint` wraps the standalone linter with the same integration; bare `pnpm exec oxlint` and `pnpm exec vp lint` bypass it. The Zed Oxlint server uses the same wrapper. Keep `@effect/tsgo`, `tsrs`, and Oxlint on versions listed together in Effect's supported-component table. These integrations support Linux glibc x64/ARM64, macOS x64/ARM64, and Windows x64, not Linux musl or Windows ARM64.

Every Effect lint rule except `missing-pipeable-signature`, `unstable-api-usage`, and `api-stability-leak` is explicitly enabled
as an error, including rules disabled by upstream presets. Do not change API
shapes to satisfy the disabled pipeability rule. `scripts/effectLint.test.ts` checks coverage
against the installed plugin's schema so upgrades cannot silently omit new
rules. Fix findings rather than disabling additional rules. Unstable API usage
and exposure through public exports are permitted globally: the platform, HTTP,
AI, and test integrations deliberately depend on these APIs, so do not maintain
per-export `allowedUnstableApis` grants or `@stability unstable` tags solely for
these diagnostics. This policy does not make upstream unstable APIs stable.
`effecttsgo/schema-class-missing-brand` checks `Class`, `TaggedClass`, and
`Opaque` declarations only: `brandedSchemaClasses` in `tsconfig.effect.json`
omits `Error` and `TaggedError` because Confect's error classes are nominal
through their runtime markers and application errors need no brand.
Keep compatibility exceptions local and documented: existing structural service
identifiers retain their public requirement types, and Convex handler entry
points provide invocation-local layers before the terminal runner executes them.
The CLI evaluator retains native fork IPC for process isolation and compatibility
with user modules; its adapter and lifecycle tests have line-scoped exceptions.

## Build System

Packages are built with tsdown (JavaScript output) plus TypeScript project references: each package has a composite `tsconfig.src.json`, and `tsrs -b` typechecks the graph in dependency order and emits the `.d.ts` declarations (tsdown is configured with `dts: false`). The exception is `@confect/cli`, which ships only a binary: it has no `tsconfig.src.json` and emits no declarations; its build is tsdown-only and its sources are typechecked by the root `tsconfig.json`.

**Critical: packages must be rebuilt with `pnpm build` after source changes for those changes to be reflected outside their package directory.** Consumers import from `dist/`, not `src/`. During development, use `pnpm dev` to watch-rebuild all packages automatically: it runs tsdown in watch mode in every package (JavaScript output) alongside a single root `tsrs -b --watch` over the project-reference graph (declaration output, in dependency order).

Build, lint, and format run through Vite+ (`vp`), which orders packages by their dependency graph and caches results. There are no per-package script variants at the root; target a single package ad hoc with `vp run --filter <pkg> <task>` (e.g. `vp run --filter @confect/core build`). Tests run through Vitest directly (not `vp`); target one package's suite with `vitest run --project @confect/core`.

### Key Commands (run from repo root)

- `pnpm build` - Build all @confect packages (cached, dependency-ordered)
- `pnpm dev` - Watch-rebuild all packages (tsdown watchers + `tsrs -b --watch` for declarations)
- `pnpm dev:example`/`pnpm dev:docs` - Run the example app/docs site
- `pnpm test` - Run the default Vitest projects, including repository scripts, CLI integration, and type tests
- `pnpm typecheck` - Typecheck the package graph and test suites via `tsrs -b` (project references, incremental)
- `pnpm check:examples` - After `pnpm build`, typecheck fenced public API examples with `@effect/docgen` and `tsrs`. Imports from `confect/_generated/*` resolve to the example app. Snippets are not executed and docgen's Markdown is discarded.
- `pnpm typecheck:inexact` - Refresh normal package declarations, then typecheck every package's sources and tests with `exactOptionalPropertyTypes: false`
- `pnpm --filter example typecheck:inexact` - Typecheck both example projects with `exactOptionalPropertyTypes: false` (run `pnpm build` first)
- `pnpm lint`/`pnpm lint:fix` - Lint (Oxlint + Syncpack); `lint:fix` writes fixes
- `pnpm format`/`pnpm format:check` - Format (Oxfmt + Syncpack); `format` writes, `format:check` only checks
- `pnpm check` - Format, lint, and type checks together (`effect-tsgo --tsrs-lint vp check`)
- `pnpm clean` - Remove dist, coverage, and node_modules everywhere

## Testing

The root `vitest.config.ts` discovers package test configs plus the `scripts` and `oxlint-rules` projects. Discover only explicit Vitest configs so packages without tests do not load their Vite+ build plugins into the test runner. Packages share test settings through `vitest.shared.ts` and coverage settings through `vitest.coverage.ts`; root runs keep coverage opt-in (`--coverage`). Run the script suites alone with `pnpm exec vitest run --project scripts`. Tests that need Bun APIs launch Bun as a subprocess.

Tests import the public package specifiers (e.g. `@confect/core/Ref`); `vitest.shared.ts` aliases those to each package's `src/` so suites run against source rather than built `dist/`.

### Test organization

- **Keep unit tests per-module.** Use `packages/<package>/test/<Module>.test.ts` for a source module's public contract. When a feature spans several modules, extend their existing suites rather than introducing a feature-named root suite.
- **Organize assertions by ownership.** A unit test may construct inputs with other modules; place it in the suite for the module whose contract it verifies.
- **Keep integration coverage separate.** Tests whose purpose is to verify how modules work together or interact across runtime boundaries belong in integration suites. Extend the relevant existing suite and reuse its harness and fixtures rather than adding a parallel setup in the unit-test directory.
- **Keep live-API suites opt-in.** A suite that calls a real service lives in `packages/<package>/test/cloud`, has its own `vitest.cloud.config.ts` and `test:cloud` script, and stays out of the package's default Vitest project.
- **Make new integration conventions explicit.** If integration coverage needs a new layout, document its location and configure test discovery explicitly.
- Use plain tests for pure values and types. Use `it.effect` for Effect workflows, provide scoped services through layers, and check typed failures with `Effect.flip`. Keep spies for observable behavior such as call order, receiver identity, or resource cleanup.
- Test each behavior at the cheapest boundary that can expose its failure. Exercise the real process, filesystem, or backend when its behavior is part of the contract. Prefer a readiness signal over sleeping for an estimated duration.

### Running tests

Run `pnpm test` for the default suite, or target a single package with `vitest run --project @confect/<pkg>` (e.g. `vitest run --project @confect/core`). Run tests with `vitest run`, not `vp test`—the Vite+ test runner mishandles type-only test files. Convex integration suites have dedicated scripts: `pnpm test:server:mock-backend`, `pnpm test:server:local-backend`, `pnpm test:js:local-backend`, and `pnpm test:alchemy:local-backend`. The local-backend suites share `tools/local-backend` and must run sequentially because they use the same ports. The Alchemy suite deploys to that backend as a self-hosted target; see `packages/alchemy/test/local-backend/README.md`. Regenerate their shared fixture project with `pnpm codegen:local-backend`. The Alchemy suites deploy functions that use bindings from their own fixture application, `packages/alchemy/test/fixtures/app`, and the cloud suite also deploys `packages/alchemy/test/fixtures/cloudflare-app`, whose Node action uses a Cloudflare KV binding; regenerate both with `pnpm codegen:alchemy:fixtures`. `pnpm test:alchemy:cloud` runs `@confect/alchemy`'s provider tests against the real Convex management and deployment APIs through `@alchemy.run/test` scratch stacks. It is opt-in: it needs `CONVEX_ACCESS_TOKEN` for a team set aside for testing, creates and deletes projects in the token's team, and is not part of `pnpm test`. CI runs it in the `Alchemy Cloud` workflow against a dedicated team; see `packages/alchemy/test/cloud/README.md`. `pnpm test:platform:cloud` runs `@confect/platform`'s clients against the real Convex management and deployment APIs, provoking each error code the package names on the operation that returns it. It is opt-in: it needs `CONVEX_ACCESS_TOKEN` for a free-plan team set aside for testing, creates and deletes `confect-platform-test-` projects in the token's team, and is not part of `pnpm test`. Its tests live in `packages/platform/test/cloud` with their own `vitest.cloud.config.ts`; the package's default project runs only `test/*.test.ts`. CI runs it in the `Platform Cloud` workflow, which is not a required check; see `packages/platform/test/cloud/README.md`.

## Versioning and Publishing

All @confect packages are in a fixed version group via Changesets, meaning they are always versioned and released together. Use `pnpm changeset` to create a changeset before merging a PR with user-facing changes.

## Capy development environment

### Running the example app

The example app is in `apps/example`. To start it:

```bash
cd apps/example
pnpm dev
```

This runs Vite, the Convex local backend, the Confect codegen watcher, and a
`tsrs` typecheck watcher concurrently. Convex's embedded checker only supports
`tsc` and `tsgo`, so it is disabled in the example scripts. The Rust watcher
reports frontend and backend errors without blocking Convex's hot pushes;
`pnpm --filter example typecheck` and CI remain the blocking checks. The
`convex-codegen` script runs a blocking Rust check after generation.

#### Convex environment variables

The Convex local backend requires certain environment variables. After starting the dev server for the first time (so the local backend is initialized), set them from the checked-in defaults file:

```bash
cd apps/example
pnpm convex env set < .env.defaults
```

This bulk-sets all variables from `.env.defaults` (added in convex 1.33.0). The values are stored in the local backend's state (`.convex/`) and persist across restarts, but not across fresh clones or environment resets.

#### Ports

The example app uses three local ports, all accessible from the browser:

- **5173**: Vite dev server (frontend)
- **3210**: Convex backend (WebSocket sync, used by `VITE_CONVEX_URL`)
- **3211**: Convex HTTP actions server (used by `VITE_CONVEX_SITE_URL`)

<!-- opensrc:start -->

## Source Code Reference

Source code for dependencies is available in `opensrc/` for deeper understanding of implementation details.

See `opensrc/sources.json` for the list of available packages and their versions.

Use this source code when you need to understand how a package works internally, not just its types/interface.

### Fetching Additional Source Code

To fetch source code for a package or repository you need to understand, run:

```bash
npx opensrc <package>           # npm package (e.g., npx opensrc zod)
npx opensrc pypi:<package>      # Python package (e.g., npx opensrc pypi:requests)
npx opensrc crates:<package>    # Rust crate (e.g., npx opensrc crates:serde)
npx opensrc <owner>/<repo>      # GitHub repo (e.g., npx opensrc vercel/ai)
```

<!-- opensrc:end -->
