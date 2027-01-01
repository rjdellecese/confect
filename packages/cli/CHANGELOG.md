# @confect/cli

## 12.1.0

### Minor Changes

- 0f2e5ca: Require `effect@~4.2.2` and, where used, `@effect/platform-node@~4.2.2`. For `@confect/ui`, install `effect@4.2.2` or `effect@4.2.3`.

  Stop the evaluation worker when `confect dev` exits unexpectedly.

## 12.0.1

### Patch Changes

- 30963db: Speed up `confect codegen` and `confect dev` when many modules import the same dependencies.

## 12.0.0

### Patch Changes

- Updated dependencies
  - @confect/core@12.0.0
  - @confect/server@12.0.0

## 11.1.0

### Minor Changes

- a6b9d93: Add dependencies, which provide your own Effect services to handlers and middleware implementations. Previously a handler could use one of your services only by providing it inside the handler's own Effect. Now a handler or middleware implementation can leave the service as a requirement, and `Dependency.layer` provides it once for the group:

  ```ts
  const send = FunctionImpl.make(invitations, "send", ({ address }) =>
    Effect.gen(function* () {
      const emailClient = yield* EmailClient;
      yield* emailClient.send(address, "You're invited");
    }),
  );

  export default GroupImpl.make(invitations).pipe(
    Layer.provide(send),
    Layer.provide(Dependency.layer(EmailClientLive)),
    GroupImpl.finalize,
  );
  ```

  To provide services to every group, default-export a layer from `confect/dependencies.ts`:

  ```ts
  // confect/dependencies.ts
  import * as Layer from "effect/Layer";

  import { EmailClientLive } from "./EmailClient";
  import { TracerLive } from "./Tracer";

  export default Layer.mergeAll(EmailClientLive, TracerLive);
  ```

  To provide services to one function type, default-export a layer from `confect/dependencies.query.ts`, `confect/dependencies.mutation.ts`, `confect/dependencies.action.ts`, or `confect/dependencies.nodeAction.ts`. Only Node action groups import the Node action file, so it can import Node.js built-ins.

  Handlers can use the services of these files, and so can a group's `Dependency.layer` layers and middleware when every function in the group gets them. A group that registers its own layer for the same service uses its own. Run `confect codegen` after upgrading and after adding or removing one of these files; `confect dev` picks them up on its own.

  Confect builds these layers for each invocation of a query, mutation, action, or Node action and closes their scope when the invocation ends. `GroupImpl.finalize` is a type error until `Dependency.layer` or one of these files provides every such service.

- f022e3d: Require Effect 4.2. Every `@confect/*` package now peers on `effect` `~4.2.0`, and `@confect/server` on `@effect/platform-node` `~4.2.0`. Upgrade `effect` and `@effect/platform-node` to 4.2 alongside this release.

  `@confect/foldkit` is no longer published; 11.0.0 is its last release. Foldkit requires Effect 4.1, so apps that use it stay on Confect 11.0.

### Patch Changes

- 4fe8d7e: `confect dev` no longer regenerates every file after a save that fails to build. It checks only the files the broken save affects, both while the error persists and once it is fixed. It also no longer prints "Generated files are up-to-date" while build errors are still being reported.
- 04a1ce5: Fix `confect codegen` and `confect dev` when run on Windows from a path that uses 8.3 short names, such as `C:\Users\RUNNER~1\...` under `%TEMP%`. Previously `codegen` reported build errors at paths outside the project and `dev` ignored saved changes; file paths the CLI prints now show the project's full path.
- edcd683: Stop `confect dev` and `confect codegen` from pausing the first time they print build warnings or errors.
- 1883181: When an impl does not use its sibling spec at runtime, `confect codegen` and `confect dev` no longer tell you it "does not import its sibling spec" when it does. They now say it does not use the spec at runtime, and that the build drops an import that no value refers to, such as one used only as a type or shadowed by a declaration of the same name, so a local `const notesSpec = …` that hides `import notesSpec from "./notes.spec"` is no longer reported as a missing import.
- 9ea0582: Fix `confect dev` occasionally logging "Dependency watcher could not rebuild" and regenerating every module after an edit that lands just as a previous rebuild finishes.
- a17b45c: Fix `confect dev` missing a save that lands while it is rebuilding. Previously it could, rarely, print "Generated files are up-to-date" while the generated files still reflected the older source, or print nothing while a build was failing, until the next save.
- 5ac160e: Report the right column for a build error on the first line of a file in `confect codegen` and `confect dev`, without the generated text that used to precede the code. A JavaScript file (`.js`, `.cjs`, `.jsx`) that uses `__filename`, `__dirname` or `import.meta.url` still has that text on its first line. `confect` no longer writes temporary `*.bundled_*.mjs` files next to `convex/convex.config.ts`, and `@confect/cli` no longer depends on `bundle-require`.
- 5870180: The generated `confect/_generated/server.ts` changed. Run `confect codegen` after upgrading if you commit generated files.
- 8b6f881: Report a failed `confect codegen` once. Previously, after printing a build, validation, or evaluation error, the command also logged the same failure as an internal error with a stack trace; it now prints only the formatted error. A file system failure in `confect codegen` or `confect dev`, such as a generated file that cannot be written, now prints as one line naming the operation and path instead of a stack trace, and other unexpected failures print without the runtime's timestamped log header. Exit codes are unchanged.
- 3991e7b: Print build errors once for every save in `confect dev` that leaves the build broken. Previously the first save that broke the build printed the error twice: once right away and again about a second later. A later save that kept the same error printed it only after that second. Now every such save prints the errors once, as soon as they are found. Build warnings print as before.
- a707b39: Fix `confect codegen` and `confect dev` building every file again, one at a time, after a build error or an import of a package that is not installed. A build error is now reported from the first build, wherever the broken file sits and ahead of a different problem in an earlier file, and a project that tolerates a missing optional package with `import("optional-package").catch(...)` no longer rebuilds file by file on every generation.

  What they print changes in four ways:

  - A build error's header is now `✘ Build errors`; each error still names its file, line, and column below it. When an error carries no location, the header names the file being built: `✘ Build errors while building notes.impl.ts`.
  - A static `import` of a package that cannot be resolved is a build error at the importing line, where it was a warning followed by `Failed to load bundled module`.
  - An `import()` or `require()` of a package that cannot be resolved is left for Node to resolve when it runs, with a warning at the importing line: `Could not resolve "optional-package"; leaving it for Node to resolve.`
  - A build warning in a file that several modules import is printed once instead of once per importer.

- 58d16a6: Fix `confect dev` and `confect codegen` failing with `TypeError: Cannot read properties of undefined (reading 'functionProvenance')` when an impl still implements functions its spec has renamed or removed, such as between saving the spec and saving the impl. They now name the impl, the group, and every function the spec does not declare, and list the functions it does declare:

  ```text
  ✘ Impl notes.impl.ts implements functions that group `notes` does not declare: list, remove; it declares: listAll. Rename or remove their `FunctionImpl.make` calls to match the spec.
  ```

- 5dce73c: Fix `confect dev` and `confect codegen` failing on Windows when a generated file they need to remove is briefly open in another program. They now retry for about a second, and if the file is still in use they report "Could not remove `<path>` because another program is still using it" instead of a raw file system error.
- 71c6d2f: Fix `confect codegen` and `confect dev` building every file on its own, and running out of memory in large workspace-linked projects, when `NODE_OPTIONS` sets `--conditions` or `--no-addons`, or when a folder under `confect/` has its own `tsconfig.json`. These projects now build like any other: files under the same `tsconfig.json` are built together, each under its own `tsconfig.json`, and packages resolve with the conditions from `NODE_OPTIONS`. Generated files are unchanged.
- bb118cc: Fix `confect dev` stopping with an "operation not permitted" error on Windows when a directory under `confect/` is deleted while it runs.

## 11.0.0

### Major Changes

- a8c89cd: Pass a bound table to `DatabaseReader.table` and `DatabaseWriter.table` so a function can read and write documents without loading unrelated table definitions. No data migration is needed: table definitions, document IDs, indexes, and function paths stay the same.

  Upgrade the Confect packages and CLI together, then run `confect codegen` before typechecking or deploying. This generates the bindings used below and replaces the old `_generated/services` types, which are incompatible with the new `@confect/server` even if your handlers don't access tables.

  ### Breaking Changes
  - In each handler, helper, or middleware, default-import the tables it uses from their individual `_generated/tables/<name>` modules. For a runtime choice between tables, import just the candidates rather than the full schema. For system reads, use `Table._storage` and `Table._scheduled_functions` from `@confect/server/Table` (formerly `Table.storageTable` and `Table.scheduledFunctionsTable`).
  - Import your implementation builders (`FunctionImpl`, `GroupImpl`, and `MiddlewareImpl`) from `_generated/server`. Remove the runtime schema import and the database schema argument from builder calls.
  - Replace `TestConfect.layer(schema, convexSchema, modules)` with `TestConfect.layer<typeof schema>(tableNames, convexSchema, modules)`. Default-import `tableNames` from `_generated/tableNames` and import the Confect schema as a type.

  By convention, default-import application tables as `<name>Table` and group specs as `<name>Spec`. These are local names, not changes to the table or function paths.

  Before:

  ```ts
  import { FunctionImpl } from "@confect/server";
  import * as Effect from "effect/Effect";
  import schema from "./_generated/schema";
  import { DatabaseReader } from "./_generated/services";
  import notesSpec from "./notes.spec";

  const list = FunctionImpl.make(schema, notesSpec, "list", () =>
    Effect.flatMap(DatabaseReader, (db) =>
      db.table("notes").index("by_creation_time").collect().pipe(Effect.orDie),
    ),
  );
  ```

  After:

  ```ts
  import * as Effect from "effect/Effect";
  import { FunctionImpl } from "./_generated/server";
  import { DatabaseReader } from "./_generated/services";
  import notesTable from "./_generated/tables/notes";
  import notesSpec from "./notes.spec";

  const list = FunctionImpl.make(notesSpec, "list", () =>
    Effect.flatMap(DatabaseReader, (db) =>
      db
        .table(notesTable)
        .index("by_creation_time")
        .collect()
        .pipe(Effect.orDie),
    ),
  );
  ```

  Keep using table names for `Id("notes")`, `documentIds.parse("notes", input)`, `vectorSearch("notes", index, query)`, and native Convex calls such as `ctx.db.query("notes")`. When `documentIds.identify(input)` finds a match, its `table` field is still a name, not a handle.

### Patch Changes

- f8315d4: Add API documentation for public functions, service methods, result types, and generated helpers.
- 140c69b: Report malformed build diagnostics during codegen instead of letting the diagnostic formatter throw.
- Updated dependencies
  - @confect/server@11.0.0
  - @confect/core@11.0.0

## 10.6.0

### Minor Changes

- d685126: Add `GroupSpec.make({ experimental_reuseContext: true })` to opt a group's queries and mutations into Convex's experimental V8 context reuse through `confect codegen` and `confect dev`. Reuse is disabled by default, does not apply to actions or child groups, and requires auditing module-level state for safety across calls and users.
- d087214: Add `MutationAuth.signJwt()` for signing deployment JWTs in mutations and mutation-only middleware, and export `MutationAuth` from generated services. Add `TestConfect.jwks()` to verify test-issued tokens with the same test instance's public keys.

### Patch Changes

- f8d47d9: Allow `@confect/cli` to use `bundle-require` 5.0.0 and `code-block-writer` 13.0.2 without changing its upper compatibility bounds.

## 10.5.0

### Minor Changes

- 3ff40bb: Fix `confect codegen` and `confect dev` failing to start with Effect 4.1, and preserve dependency tracking and build warnings on Windows. Upgrade `effect` to `~4.1.0` alongside the CLI; the CLI's Effect and `@effect/platform-node` ranges now admit only 4.1.x releases because they use APIs that may break between minor versions.

## 10.4.1

No changes in this release.

## 10.4.0

### Minor Changes

- 4ac364f: Add the generated `DocumentIds` service for queries and mutations: `parse` validates a string for a specific table, and `identify` discovers its table among known application and public system tables.

  Each operation returns an `Option` inside an Effect. Both accept only IDs already in their canonical format; neither fetches a document nor proves that it exists.

  Import the service from your generated services module. Use `parse` when you expect the input to be an ID for a particular table:

  ```ts
  import * as Effect from "effect/Effect";
  import { DocumentIds } from "./confect/_generated/services";

  const parseNoteId = (input: string) =>
    Effect.gen(function* () {
      const documentIds = yield* DocumentIds;
      return yield* documentIds.parse("notes", input);
    });
  ```

  Use `identify` when you do not know the table. Match the result to handle an unrecognized ID or use the identified table and ID:

  ```ts
  import * as Effect from "effect/Effect";
  import * as Option from "effect/Option";
  import { DocumentIds } from "./confect/_generated/services";

  const describeDocumentId = (input: string) =>
    Effect.gen(function* () {
      const documentIds = yield* DocumentIds;
      const identifiedId = yield* documentIds.identify(input);

      return Option.match(identifiedId, {
        onNone: () => "No known table matches this ID",
        onSome: (matchedId) => `${matchedId.table}: ${matchedId.id}`,
      });
    });
  ```

### Patch Changes

- 64c35ab: Fix the 10.3.2 code-generation performance regression affecting `confect codegen` and `confect dev`.

  Restart `confect dev` manually after changing TypeScript configuration, package metadata, or installed dependencies. Ordinary source edits continue to update automatically.

  Resolve `${configDir}` path aliases consistently with TypeScript when `..` follows a wildcard. For example, with `"@/*": ["${configDir}/fixtures/*/../value.ts"]`, an import of `@/a/b` resolves to `fixtures/value.ts`, not `fixtures/a/value.ts`.

## 10.3.2

### Patch Changes

- 99c572e: Fix repeated regeneration in `confect dev` when TypeScript files are imported through both relative paths and package self-references, and preserve self-reference `import` and `require` export conditions during code generation.
- 7df4f68: Keep module resolution and inherited TypeScript configuration consistent between `confect codegen` and `confect dev`. Restart `confect dev` automatically when configuration or dependency-resolution inputs change, while keeping ordinary source edits incremental and avoiding regeneration for unchanged inputs. Reduce entry-file resolution overhead in both commands and verification overhead for dev updates without missing dependency or configuration changes.

  Fix `${configDir}` aliases with wildcard matches followed by `..` so they resolve to the matched directory's parent.

## 10.3.1

### Patch Changes

- 1b1cb1c: Avoid repeated full generation in `confect dev` when startup creates missing generated bindings, while preserving edits made during generation.
- 19a0ce3: Keep `confect codegen` and `confect dev` on their shared build when an application imports a package subpath that only CommonJS resolution can find, such as `next/headers` from a package without `exports`. The shared build previously failed on such an import, and every group then fell back to its own build, which made full generation many times slower in large applications.
- 99e40b5: Fix missing import validation and build warnings in `confect codegen` and `confect dev` when source or temporary directories use symlinked paths.
- abe78fe: Keep saves of existing spec, table, and implementation files incremental in `confect dev` when the filesystem reports them as creation or removal events.
- b970ca4: Explain shared-build fallbacks in debug logs for `confect codegen` and `confect dev`, including the original compilation error or the reason individual builds are required.

## 10.3.0

### Minor Changes

- 924004d: Require `effect` 4.0.4 or newer in the 4.x series for the CLI and server, alongside updated `@effect/platform-node`, `@effect/ai-openai-compat`, and `@effect/ai-openrouter` dependencies.

### Patch Changes

- 33eaf6a: Reduce the initialization cost of generated function references in projects with many groups.

  Fix `confect/_generated/spec.ts` failing to typecheck with "Type instantiation is excessively deep and possibly infinite" (TS2589) in projects with many top-level or child groups, while keeping `refs` precisely typed.

  Run `confect codegen` after upgrading to regenerate existing files before typechecking or deploying. User-authored group definitions using `GroupSpec.make()`, `GroupSpec.makeNode()`, `.addFunction()`, and `.middleware()` do not need to change.

- 3d6c37e: Reduce `confect dev` memory use and reload time, and speed up `confect codegen` in applications with many groups and tables. Development reloads no longer retain previously evaluated application modules. Implementation-only edits revalidate affected groups without reloading unrelated implementations; specification, table, and shared dependency edits regenerate only affected declarations and validate their implementations. Adding or removing files, changing configuration, and recovering from generation errors still trigger full generation.

  Avoid redundant regeneration, dependency rebuilds, and Convex deployment retries while preserving edits made during startup or regeneration. Startup, error recovery, and explicit `confect codegen` still notify Convex when generated contents are unchanged.

  Keep generated files up to date when optional sources are deleted while an implementation is invalid. Keep development watching active when directories disappear during discovery or watching, and report dependency watcher failures instead of announcing that generated files are up to date after a failed rebuild.

- 2a2c076: Reduce Convex deployment analysis overhead for generated functions while retaining source maps and existing validation and handler behavior. After upgrading, regenerate with `confect codegen` or `confect dev` before typechecking or deploying existing projects.

## 10.2.0

### Minor Changes

- 0c757d3: Export an `Id<TableName>` type alongside the `Id` schema constructor in `confect/_generated/id`. After regenerating with `confect codegen`, use `Id<"notes">` to annotate IDs and `Id("notes")` to define their schemas. Both forms accept your declared table names and Convex system table names, including `"_storage"` and `"_scheduled_functions"`.

  ```ts
  import type { Id } from "./confect/_generated/id";

  type NoteProps = { noteId: Id<"notes"> };
  ```

## 10.1.0

### Minor Changes

- b7a9b62: Update the CLI's `@effect/platform-node` dependency to `^4.0.1` and `exsolve` to `^1.1.3`, and update the server's `@effect/ai-openai-compat` and `@effect/ai-openrouter` dependencies to `4.0.1`.

  Raise the `effect` peer requirement for `@confect/cli` and `@confect/server` from `^4.0.0` to `^4.0.1`. Applications using either package must install Effect 4.0.1 or a newer compatible 4.x release.

### Patch Changes

- c2a1c6a: Fix `confect dev` recovery after an initial generation failure: keep watching table and spec dependencies even when generated bindings or a sibling implementation are missing, so fixing those files retries generation without restarting. Incomplete spec/implementation pairs still report an error until both files are valid.

## 10.0.0

### Major Changes

- c05ae0b: Migrate Confect to Effect 4, add middleware, experimental composable query streams, Foldkit bindings, and Convex AI gateway integrations. This release requires changes to function argument declarations, HTTP routers, runner calls, and test setup when upgrading from v9.

  ### Requirements
  - All Confect packages require Node.js 24 or later and `effect ^4.0.0`.
  - `@confect/server` requires `convex ^1.45.0`.
  - `@confect/server`'s optional `@effect/platform-node` peer requires `^4.0.0` for Node actions.
  - The new `@confect/foldkit` package requires `foldkit ^0.165.0`.

  Confect no longer depends on `@effect/platform` or `@effect/cli`. Run `confect codegen` to regenerate the v10 bindings after updating your Confect declarations.

  ### Breaking changes

  #### Declare function arguments as lazy field maps

  Pass a callback returning the fields of an argument object, rather than a callback returning `Schema.Struct`. This applies to queries, mutations, actions, and paginated queries. You can omit `args` when a function takes no arguments; Confect supplies an empty object. Keep `returns`, `item`, and `error` as callbacks returning schemas.

  **Before:**

  ```ts
  import { FunctionSpec } from "@confect/core";
  import * as Schema from "effect/Schema";

  FunctionSpec.publicQuery({
    name: "greet",
    args: () => Schema.Struct({ name: Schema.String }),
    returns: () => Schema.String,
  });
  ```

  **After:**

  ```ts
  import { FunctionSpec } from "@confect/core";
  import * as Schema from "effect/Schema";

  FunctionSpec.publicQuery({
    name: "greet",
    args: () => ({ name: Schema.String }),
    returns: () => Schema.String,
  });
  ```

  #### Keep table declarations client-safe

  Import `Table` from `@confect/core` in your table declarations. Specs can then return a generated table's `Doc` without pulling server code into the client. `confect codegen` rejects value imports of `@confect/server` anywhere reachable from a spec, including table and generated modules. Type-only imports remain allowed.

  **Before:**

  ```ts
  import { Table } from "@confect/server";
  import * as Schema from "effect/Schema";

  export default Table.make(() => Schema.Struct({ text: Schema.String }));
  ```

  **After:**

  ```ts
  import { Table } from "@confect/core";
  import * as Schema from "effect/Schema";

  export default Table.make(() => Schema.Struct({ text: Schema.String }));
  ```

  Table declarations still return a schema, not the field maps now used by function arguments. The server's `Table` re-exports remain available for server-only use. Run `confect codegen` to regenerate the deploy schema and client-safe table bindings.

  #### Use serializable schemas and handle updated errors

  Confect function schemas must encode to Convex values. Use a serializable codec such as `Schema.OptionFromNullOr(...)` for an `Option` crossing that boundary: `Schema.Option` no longer provides the serialized representation expected there.

  Table schemas support object-shaped transformations, encoded-key mappings, brands, suspended schemas, and unions of those schemas while retaining Convex system fields. Every step must remain object-shaped; class schemas such as `Schema.Class` are not valid table schemas.

  Decode failures now use `Schema.SchemaError` instead of `ParseError`, including JavaScript clients, React hooks, and test helpers. React `useMutation` and `useAction` calls with declared errors return Effect `Result` values instead of `Either` values. Update matching and error annotations accordingly.

  #### Replace HTTP API mounts with route layers

  Replace Confect's `HttpApi.make` with `HttpRouter.make`. The old record of path prefixes and `apiLive`, `middleware`, and `scalar` options is replaced by one layer registering all routes. Build API routes with Effect's `HttpApiBuilder.layer`, provide each group's handlers, and add Scalar documentation explicitly.

  For an API named `Api` and its group handler layer `ApiLive`:

  **Before:**

  ```ts
  import { HttpApi as ConfectHttpApi } from "@confect/server";
  import * as HttpApiBuilder from "@effect/platform/HttpApiBuilder";
  import * as Layer from "effect/Layer";

  export default ConfectHttpApi.make({
    "/api/": {
      apiLive: HttpApiBuilder.api(Api).pipe(Layer.provide(ApiLive)),
    },
  });
  ```

  **After:**

  ```ts
  import { HttpRouter as ConfectHttpRouter } from "@confect/server";
  import * as Layer from "effect/Layer";
  import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
  import * as HttpApiScalar from "effect/http-api/HttpApiScalar";

  export default ConfectHttpRouter.make(
    Layer.mergeAll(
      HttpApiBuilder.layer(Api).pipe(Layer.provide(ApiLive)),
      HttpApiScalar.layer(Api, { path: "/api/docs" }),
    ),
  );
  ```

  Put the endpoint prefix on the Effect API itself, for example with `.prefix("/api")`. For interactive documentation, configure Scalar's `baseServerURL` with your deployment's site URL. Missing API handler groups are compile-time errors. You can merge plain routes from `effect/http/HttpRouter.add` and global middleware from `HttpRouter.middleware` into the same layer.

  The returned Convex router serves Effect routes through a catch-all at `/`; plain Convex routes added to it still take precedence. Route-layer construction, handlers, and middleware can read Convex environment variables through Confect's configuration provider.

  #### Call named runner methods

  `QueryRunner`, `MutationRunner`, and `ActionRunner` are no longer callable services. Destructure `runQuery`, `runMutation`, or `runAction` instead.

  **Before:**

  ```ts
  import * as Effect from "effect/Effect";

  const firstNote = Effect.gen(function* () {
    const runQuery = yield* QueryRunner;
    return yield* runQuery(refs.public.notes.getFirst, {});
  });
  ```

  **After:**

  ```ts
  import * as Effect from "effect/Effect";

  const firstNote = Effect.gen(function* () {
    const { runQuery } = yield* QueryRunner;
    return yield* runQuery(refs.public.notes.getFirst, {});
  });
  ```

  Runner availability is unchanged. Inside queries or mutations, `runQuery` also accepts a third argument such as `{ transactionLimits: { documentsRead: 100 } }`. Inside mutations, `runMutation` accepts limits such as `{ transactionLimits: { documentsWritten: 10 } }`, and `runQuery` can request `useStaleSnapshot`. Supplying `useStaleSnapshot` requires a mutation context even when it is `false`. Actions and HTTP handlers use runners without transaction options; `runAction` has no options argument.

  #### Yield upload URL generation directly

  `StorageWriter.generateUploadUrl` is an Effect value instead of a zero-argument function.

  **Before:**

  ```ts
  import * as Effect from "effect/Effect";

  const uploadUrl = Effect.gen(function* () {
    const storage = yield* StorageWriter;
    return yield* storage.generateUploadUrl();
  });
  ```

  **After:**

  ```ts
  import * as Effect from "effect/Effect";

  const uploadUrl = Effect.gen(function* () {
    const storage = yield* StorageWriter;
    return yield* storage.generateUploadUrl;
  });
  ```

  Methods that take arguments, such as `delete(storageId)`, remain functions.

  #### Provide test layers without an extra call

  `TestConfect.layer(schema, convexSchema, modules)` now returns a layer directly instead of a function returning that layer. For a project that exports the result as `TestConfect.layer`:

  **Before:**

  ```ts
  const test = testEffect.pipe(Effect.provide(TestConfect.layer()));
  ```

  **After:**

  ```ts
  const test = testEffect.pipe(Effect.provide(TestConfect.layer));
  ```

  Each separate provision still creates a fresh test database.

  #### Update handwritten container annotations

  Read assembled groups with `Spec.groups(spec)` instead of `spec.groups`, and tables with `DatabaseSchema.tables(schema)` instead of `schema.tables`. Explicit `Spec.Spec`, `DatabaseSchema.DatabaseSchema`, and `DataModel.DataModel` annotations now take a record keyed by name rather than a union of members.

  **Before:**

  ```ts
  type AppSpec = Spec.Spec<typeof notesGroup>;
  type AppSchema = DatabaseSchema.DatabaseSchema<typeof notesTable>;
  type AppDataModel = DataModel.DataModel<typeof notesTable>;
  ```

  **After:**

  ```ts
  type AppSpec = Spec.Spec<{ readonly notes: typeof notesGroup }>;
  type AppSchema = DatabaseSchema.DatabaseSchema<{
    readonly notes: typeof notesTable;
  }>;
  type AppDataModel = DataModel.DataModel<{
    readonly notes: typeof notesTable;
  }>;
  ```

  Ordinary builder calls are unchanged, and `DataModel.FromTables` still accepts a table union. Adding a group under an existing name replaces both its value and its inferred type. Run `confect codegen` rather than editing generated annotations.

  #### Review configuration and time-dependent queries

  Confect's configuration provider now treats empty-string environment variables as missing values, so `Config.withDefault` and `Config.option` recover from them.

  Raw `Date.now()` calls in queries now observe time and invalidate Convex's query cache instead of returning v9's globally stubbed value. Explicit Effect clock reads such as `Clock.currentTimeMillis` and `Clock.currentTimeNanos` continue to opt into time tracking. Effect's internal timestamps for logging and tracing do not invalidate the cache.

  ### Middleware with typed services and errors

  Add reusable policies in `confect/middleware/`, with a client-safe `<Name>.spec.ts` and a server-side `<Name>.impl.ts`. This directory is reserved and can no longer contain ordinary function groups.

  Declare a policy with `MiddlewareSpec.MiddlewareSpec`, including its provided services, error schema, and explicit query/mutation/action coverage. Attach it with `.middleware(Policy)` on a group or individual function, or declare an `options` schema and use `.middleware(Policy, options)`. Options are validated without coercion and must be client-safe because generated refs carry them.

  Implement policies with `MiddlewareImpl.make`, `MiddlewareImpl.makeByFunctionType`, or `MiddlewareImpl.provides`, then supply the implementation to the group layer. Callbacks receive `{ invocation }`, plus `options` when declared. Policies run after argument decoding, with group policies before function policies, and can supply services to later policies and handlers. Typed policy failures reach clients alongside function errors and short-circuit the remaining chain.

  The same policy can run more than once with different options; equivalent attachments are rejected. Coverage and service dependencies are checked, missing implementations fail codegen, middleware does not propagate to subgroups, and plain Convex functions cannot have Confect middleware attached.

  ### Experimental composable query streams

  Use `reader.table(...).stream(index, range?, order?)` and `QueryStream` from `@confect/server` to merge, filter, map, join, deduplicate, narrow, and reverse indexed queries while retaining cursor pagination. Ordering compatibility is checked, joins can provide left-join placeholders, effectful filters and maps support ordered concurrency, and reversing a distinct stream preserves its selected representatives.

  ```ts
  import { QueryStream } from "@confect/server";
  import * as Effect from "effect/Effect";

  const firstPage = Effect.gen(function* () {
    const reader = yield* DatabaseReader;
    const stream = reader.table("notes").stream("by_creation_time");
    return yield* QueryStream.paginate(stream, {
      cursor: null,
      numItems: 20,
      maximumRowsRead: 1000,
    });
  });
  ```

  Read budgets count underlying reads, including documents filtered out of the result; byte budgets are estimates. Invalid page sizes and read limits are rejected before reads. If a budget prevents safe progress or splitting, pagination fails rather than skipping results. Increase the budget or reduce the query's read requirements.

  Use React's new `useStreamPaginatedQuery` for stream-backed paginated queries. It pins loaded page ranges, handles page splits, and restarts on invalid cursors. Foldkit pagination also preserves page ranges during navigation. Ordinary paginated queries and `usePaginatedQuery` remain available.

  All `QueryStream` APIs are experimental. Treat cursors as opaque continuation values, but do not treat them as confidential: they expose order-key values. Avoid public pagination over sensitive indexed fields unless those fields are fixed with `eq`.

  ### Foldkit client bindings

  Add `@confect/foldkit` for Foldkit applications. `Client.layer` provides the scoped client; `Command.query`, `Command.mutation`, and `Command.action` turn Confect calls into commands with declared messages and required success/error handlers. The factories support Foldkit interruption, and the corresponding `queryEffect`, `mutationEffect`, and `actionEffect` helpers support handwritten command definitions.

  `Subscription.reactiveQuery` follows optional arguments derived from your model and manages the live query subscription. `PaginatedQuery` and `Subscription.paginatedQuery` provide reactive next/previous-page navigation, preserve the last complete page while refreshing, ignore superseded settlements, and recover from invalid cursors. Failed refreshes retain stale data, and typed function errors remain available to your message handlers.

  ### Convex AI gateway models

  Use `AiGatewayLanguageClient` and `AiGatewayLanguageModel` to call language models through the Convex AI gateway from actions without supplying provider API keys. Use `AiGatewayDecisionClient` and `AiGatewayDecisionModel` with Effect's `DecisionModel` to classify inputs, apply rubrics, and estimate probabilities.

  ```ts
  import {
    AiGatewayLanguageClient,
    AiGatewayLanguageModel,
  } from "@confect/server";
  import * as Layer from "effect/Layer";
  import * as FetchHttpClient from "effect/http/FetchHttpClient";

  const Claude = AiGatewayLanguageModel.model(
    "anthropic/claude-sonnet-4.5",
  ).pipe(
    Layer.provide(AiGatewayLanguageClient.layer),
    Layer.provide(FetchHttpClient.layer),
  );
  ```

  Provide the model to Effect AI operations from `effect/ai`. Disabled or unavailable gateways report typed errors during client construction. Both gateway clients obtain current service credentials before each request, including when reused in long-running actions.

  ### Storage, metadata, logging, and authentication
  - Use the unified generated `Storage` service for download URLs, upload URLs, deletion, blob reads, and blob writes. Each operation retains its context restrictions; the existing storage services remain supported.
  - Cancel scheduled functions with `Scheduler.cancel(id)`, using the ID returned by `runAfter` or `runAt`.
  - Read function and deployment information with `ExecutionMetadata`, request information with `RequestMetadata`, and transaction metrics with `TransactionMetadata`. Generated services expose them only in the contexts that support each capability.
  - `Effect.log*` output uses matching Convex severities in functions and HTTP routes while preserving Effect metadata and custom loggers. `ConvexLogger` is available for explicit configuration, and logs remain associated with the current invocation when Node actions reuse a process.
  - JavaScript `WebSocketClient` and Foldkit `Client` authentication callbacks can require Effect services. Supply them when running `setAuth` and keep scoped dependencies alive while authentication is registered; later token refreshes use the supplied services.
  - JavaScript clients support per-module imports such as `@confect/js/WebSocketClient` and `@confect/js/HttpClient`; root imports are unchanged.

  ### Fixes and diagnostics
  - Preserve precise function error types when `exactOptionalPropertyTypes` is disabled, rather than widening functions without declared errors to `any`.
  - Exclude `_id` and `_creationTime` from patch value types derived from full documents.
  - Preserve `ConvexError.data` when a handler throws a `ConvexError` inside an Effect.
  - Reject non-finite values in Confect's schemas for system timestamps, stored file sizes, and pagination options. User-authored `Schema.Number` fields can still represent Convex's non-finite numbers.
  - Keep queries, mutations, and module initialization compatible with Convex's timer restrictions during long Effect computations.
  - Fail codegen with a descriptive error for malformed `convex.json` instead of silently ignoring it.
  - Add tracing spans for client calls, server functions, database writes and pagination, stream consumers, and code-generation passes.

## 10.0.0-next.27

### Minor Changes

- 6424f03: Require stable `effect@^4.0.0` and matching Effect platform and AI provider packages. `@confect/foldkit` now requires `foldkit@^0.165.0`, which supports Effect 4.0.0 without a peer-dependency override.

## 10.0.0-next.26

### Minor Changes

- 84acb99: Add nested transaction controls to runner methods and replace callable runner services with objects exposing named methods.

  ### Breaking Changes
  - `QueryRunner`, `MutationRunner`, and `ActionRunner` are no longer callable. Use their `runQuery`, `runMutation`, and `runAction` methods instead.

  To migrate, destructure the named method from the service. Apply the same change to mutation and action runners; their availability in handlers is unchanged.

  **Before:**

  ```ts
  const firstNote = Effect.gen(function* () {
    const runQuery = yield* QueryRunner;
    return yield* runQuery(refs.public.notes.getFirst, {});
  });
  ```

  **After:**

  ```ts
  const firstNote = Effect.gen(function* () {
    const { runQuery } = yield* QueryRunner;
    return yield* runQuery(refs.public.notes.getFirst, {});
  });
  ```

  Pass `{ transactionLimits: { documentsRead: 100 } }` as the third argument to `runQuery` in queries or mutations. For `runMutation`, pass `{ transactionLimits: { documentsWritten: 10 } }` inside mutations. `runQuery` also accepts `useStaleSnapshot` inside mutations; supplying it requires a mutation context even when its value is `false`. `runAction` has no options parameter, and action and HTTP handlers continue using runners without transaction options.

- 2cb72ec: Add a unified `Storage` service, available from generated services, for retrieving download URLs, generating upload URLs, deleting files, and reading or storing blobs. Each operation retains its existing context restrictions, and the previous storage services remain available for compatibility.

  ```ts
  import * as Effect from "effect/Effect";
  import { Storage } from "./_generated/services";

  const uploadUrl = Effect.gen(function* () {
    const storage = yield* Storage;
    return yield* storage.generateUploadUrl;
  });
  ```

## 10.0.0-next.25

### Minor Changes

- 0d85daf: Add `ExecutionMetadata`, `RequestMetadata`, and `TransactionMetadata` services for reading function and deployment metadata, request metadata, and current transaction metrics. Generated services expose each capability to the function contexts that support it, including middleware and HTTP handlers where applicable.

  ```ts
  import * as Effect from "effect/Effect";
  import {
    ExecutionMetadata,
    TransactionMetadata,
  } from "./_generated/services";

  const queryDetails = Effect.gen(function* () {
    const execution = yield* ExecutionMetadata;
    const transaction = yield* TransactionMetadata;
    const fn = yield* execution.getFunction();
    const metrics = yield* transaction.getMetrics();

    return {
      functionName: fn.name,
      remainingReads: metrics.documentsRead.remaining,
    };
  });
  ```

### Patch Changes

- f9958b9: Require `effect@^4.0.0-rc.118` and matching Effect platform packages. Upgrade Effect alongside Confect and replace `effect/unstable/*` imports with `effect/*`, using `effect/http-api` for HTTP API imports.

## 10.0.0-next.24

### Patch Changes

- 850a3c3: Require `effect@^4.0.0-rc.117` across `@confect/*` and `@effect/platform-node@^4.0.0-rc.117` for `@confect/server`'s optional Node integration. Upgrade these dependencies alongside Confect; existing Confect call sites are unchanged.

## 10.0.0-next.23

### Patch Changes

- 09f9f55: Use `Spec.groups(spec)` and `DatabaseSchema.tables(schema)` to inspect assembled group and table records. Adding a group at an existing spec name now replaces its inferred type as well as its runtime value.

  ### Breaking Changes
  - The `Spec.groups` and `DatabaseSchema.tables` accessors replace the corresponding instance properties.
  - `Spec.Spec`, `DatabaseSchema.DatabaseSchema`, and `DataModel.DataModel` take a record type instead of a union of its members. The separate `~Groups` and `~Tables` phantom properties on these containers are removed; the `Groups` and `Tables` type helpers remain available.

  Run `confect codegen` to update generated spec and schema annotations. Ordinary `Spec.make().add(...)`, `Spec.make().addAt(...)`, and `DatabaseSchema.make({ ... })` calls keep their existing syntax. `DataModel.FromTables` continues to accept a table union.

  For handwritten annotations, use `Spec.Spec<{ readonly notes: typeof notesGroup }>` or `DatabaseSchema.DatabaseSchema<{ readonly notes: typeof notesTable }>` in place of the corresponding member-union parameter.

## 10.0.0-next.22

### Minor Changes

- 6cc5834: Add experimental stream querying with reactive pagination, configurable middleware policies, and broader tracing.

  ### Stream queries and pagination

  Create composable Effect streams with `reader.table(...).stream(index, range?, order?)` and `QueryStream` from `@confect/server`. Merge, filter, map, join, deduplicate, narrow, and reverse queries without losing cursor pagination. Order keys and directions are checked by the type system. Joins support left-join placeholders through `onEmpty`, and effectful filters and maps support ordered concurrency. Reversing a distinct stream preserves its chosen representatives.

  `QueryStream.paginate` resumes from indexed cursor bounds and supports pinned page ranges, automatic split recommendations, and `maximumRowsRead`/`maximumBytesRead` budgets that count underlying query-stream reads, including filtered documents. Byte counts are estimates. If a budget prevents safe progress or splitting, pagination fails with `ReadBudgetExceededError`; increase the budget or reduce the query's read requirements.

  Use React's new `useStreamPaginatedQuery` for these queries:

  ```ts
  import { useStreamPaginatedQuery } from "@confect/react";

  const { results, status, loadMore } = useStreamPaginatedQuery(
    refs.public.notes.feed,
    {},
    {
      initialNumItems: 10,
      maximumRowsRead: 1000,
      maximumBytesRead: 512 * 1024,
    },
  );
  ```

  The hook pins loaded pages to fixed ranges, splits oversized or budget-limited pages, and restarts pagination on invalid cursors. Foldkit's `PaginatedQuery` also supports stream queries and preserves page ranges when navigating back and forward, avoiding skipped or repeated documents as data changes.

  Stream cursors expose their order-key values. Do not paginate publicly over sensitive indexed fields unless they are pinned with `eq`. All `QueryStream` APIs are experimental.

  ### Middleware options

  Declare a lazy `options` schema on `MiddlewareSpec.MiddlewareSpec`, then pass typed values with `.middleware(Policy, options)` on functions or groups. Options are validated without coercion during codegen and server registration; keep schemas and values client-safe because generated refs carry them.

  The same policy can be attached repeatedly with non-equivalent options. Every attachment runs, with group policies before function policies. Equivalent options and duplicate policies without options are rejected. Register implementations against the same spec used for attachments.

  ### Breaking changes

  Middleware callbacks passed to `MiddlewareImpl.make` or `MiddlewareImpl.makeByFunctionType` receive invocation metadata under `invocation`. To migrate, nest destructuring of `name`, `functionType`, `functionVisibility`, and decoded `args`:

  **Before:**

  ```ts
  (effect, { name, args }) => effect;
  ```

  **After:**

  ```ts
  (effect, { invocation: { name, args } }) => effect;
  ```

  Middleware with an options schema also receives `options` alongside `invocation`; middleware without one keeps its single-argument attachment API and receives only `{ invocation }`.

  ### Fixes and tracing
  - Preserve `ConvexError.data` when a handler throws a `ConvexError` inside an Effect instead of returning it as a typed failure.
  - Add named tracing spans for JavaScript client calls, server function execution, database writes and pagination, `QueryStream.unique`/`QueryStream.paginate`, and `confect codegen`/`confect dev` code-generation passes.

### Patch Changes

- 9f4e2c0: Require `effect@^4.0.0-rc.113` across `@confect/*` and raise `@confect/server`'s optional `@effect/platform-node` peer to the same range. Upgrade Effect alongside Confect; existing Confect call sites are unchanged.

  Effect's own APIs include breaking renames: use `Config.String` instead of `Config.string`, and `LanguageModel.LanguageModel` instead of `LanguageModel.Service` when annotating the result of `AiGatewayLanguageModel.make`. See the [Effect RC 113 release notes](https://github.com/Effect-TS/effect/releases/tag/effect%404.0.0-rc.113) for the complete migration guidance.

- 90c80e9: Require `effect@^4.0.0-rc.115` across `@confect/*` and `@effect/platform-node@^4.0.0-rc.115` when using `@confect/server`'s optional Node integration. Upgrade these dependencies alongside Confect; existing Confect call sites are unchanged.
- f721d2c: Remove spaces around em dashes and separator slashes in API documentation and `confect codegen` diagnostics.

## 10.0.0-next.21

### Major Changes

- a6425c5: Raise the minimum supported Node.js version to 24.

  ### Breaking Changes
  - `engines.node` is now `>=24` on every `@confect/*` package, raised from `>=22`.

  Node 22 has entered maintenance, so Confect now targets Node 24, the active LTS line. To migrate, move the Node version your project builds and runs on to 24 or later—on Node 22, installing `@confect/*` now fails your package manager's engine check. No API changes accompany the raise: code already running on Node 24 needs no edits.

## 10.0.0-next.20

## 10.0.0-next.19

## 10.0.0-next.18

### Minor Changes

- 91aebe4: Move `Table.make` to `@confect/core` so a spec that returns `notes.Doc` from `_generated/tables/notes` no longer ships `@confect/server` to the client.

  ```ts confect/tables/notes.ts
  import { Table } from "@confect/core";
  import * as Schema from "effect/Schema";

  export default Table.make(() =>
    Schema.Struct({
      text: Schema.String,
    }),
  );
  ```

  `confect codegen` now fails if any module a spec reaches value-imports `@confect/server`, including `confect/tables/` and `_generated/`. Type-only imports remain allowed.

## 10.0.0-next.17

### Minor Changes

- 126548a: Add middleware: reusable logic that runs around a group's function handlers, provides Effect services to them, and fails with typed errors that reach clients.

  Middleware lives in a reserved `confect/middleware/` directory, one `<Name>.spec.ts`/`<Name>.impl.ts` pair per middleware. Confect no longer scans that directory for function groups, so a group can no longer be defined at `confect/middleware/...`.

  Declare a middleware's client-safe interface with `MiddlewareSpec.MiddlewareSpec`—its `provides` service (type-level), its `error` schema, and the function types it may cover (`functionTypes`, one required boolean flag per function type, so every spec states its coverage outright)—and attach it in a group spec with `GroupSpec.middleware`:

  ```ts confect/middleware/RequireUser.spec.ts
  import { MiddlewareSpec } from "@confect/core";

  export class CurrentUser extends Context.Service<
    CurrentUser,
    {
      readonly user: User;
    }
  >()("confect/middleware/RequireUser.spec/CurrentUser") {}

  export class NotSignedIn extends Schema.TaggedError<NotSignedIn>()(
    "NotSignedIn",
    {},
  ) {}

  export default class RequireUser extends MiddlewareSpec.MiddlewareSpec<
    RequireUser,
    {
      provides: CurrentUser;
    }
  >()("RequireUser", {
    error: () => NotSignedIn,
    functionTypes: { query: true, mutation: true, action: false },
  }) {}
  ```

  ```ts confect/notes.spec.ts
  import RequireUser from "./middleware/RequireUser.spec";

  export default GroupSpec.make()
    .middleware(RequireUser)
    .addFunction(FunctionSpec.publicMutation({ ... }));
  ```

  Handlers of covered functions can then consume the provided service—a handler requiring `CurrentUser` type-checks exactly when a middleware providing it is attached to the group. Implement the middleware server-side with `MiddlewareImpl.make` (one strategy for all declared function types), `MiddlewareImpl.makeByFunctionType` (one per function type—the recommended shape for database-touching middleware that also covers actions), or the `MiddlewareImpl.provides` shorthand, and provide it to the group's impl layer like any function implementation:

  ```ts confect/middleware/RequireUser.impl.ts
  import { MiddlewareImpl } from "@confect/server";

  export default MiddlewareImpl.provides(
    databaseSchema,
    RequireUser,
    CurrentUser,
    Effect.gen(function* () {
      // load the user; `return yield* new NotSignedIn()` short-circuits
      return { user };
    }),
  );
  ```

  ```ts confect/notes.impl.ts
  import RequireUser from "./middleware/RequireUser.impl";

  export default GroupImpl.make(databaseSchema, group).pipe(
    Layer.provide(createNote),
    Layer.provide(RequireUser), // omitting this is a compile error at `GroupImpl.finalize`
    GroupImpl.finalize,
  );
  ```

  Middleware runs per invocation, after args are decoded and before the handler, in attachment order; a middleware failure short-circuits the rest of the chain. Its errors join the covered functions' error unions end to end: `useQuery`/`useMutation` and the `@confect/js` clients surface them as typed errors with no client-side changes.

  Middleware can also attach to a single function with `.middleware()` on the function spec—it runs inside the group-attached chain, immediately around the handler, and its errors join only that function's error union:

  ```ts
  FunctionSpec.publicMutation({ name: "deleteAll", ... }).middleware(RequireAdmin);
  ```

  A middleware can depend on one that runs earlier in the chain by declaring `requires` in its `Config` type parameter—its implementation may then consume the required service (e.g. `RequireAdmin` reading the `CurrentUser` that `RequireUser` provides). Satisfaction is type-checked at `GroupSpec.middleware` for group attachments and at `GroupImpl.make` for whole groups.

  Attaching the same middleware twice (including once at group level and once at function level), attaching one whose `functionTypes` don't cover a covered function's type, attaching any middleware to a plain-Convex function, or attaching to a group containing a matching-type plain-Convex function are all type errors. Middleware does not propagate to subgroups. `confect codegen` fails with an explicit error when a group's spec attaches a middleware its impl never provides.

  Because every `*.spec.ts` is reachable from `_generated/refs.ts`, which clients import, a spec's whole import graph is bundled into the browser—so an implementation co-located with its declaration ships server logic (table names, index names, authorization checks) to users. `confect codegen` now fails when any module a spec reaches value-imports `@confect/server`, outside the `tables/` and `_generated/` directories that legitimately need it. Type-only imports are erased before bundling and remain allowed.

### Patch Changes

- 8e4962e: Raise the required `effect` peer version to `^4.0.0-rc.111` (from `^4.0.0-rc.110`), and `@confect/server`'s optional `@effect/platform-node` peer version likewise.

  No Confect API changed, and no call-site edits are needed. `rc.111` is a patch release of Effect with nothing removed or renamed, so upgrading is a matter of installing it alongside `@confect/*`.

## 10.0.0-next.16

### Major Changes

- Migrate to Effect v4. All `@confect/*` packages now require `effect@^4.0.0-beta.97`; `@effect/platform` and `@effect/cli` are no longer dependencies (their functionality moved into `effect` core and `effect/unstable/*`).

  Breaking changes for users:

  - **Schemas** follow Effect v4's Schema API: `Schema.Union([a, b])` (array form), `Schema.Literals([...])` for literal unions, `Schema.optionalKey` in place of `optionalWith({ exact: true })`, and checks like `Schema.String.check(Schema.isMaxLength(...))` in place of piped filters.
  - **Option-returning functions** must use a codec with a serializable encoded form, such as `Schema.OptionFromNullOr(...)`—v4's `Schema.Option` encodes to an `Option` instance, which is not a Convex value.
  - **Table schemas** may now be transformations (`Schema.decodeTo` chains, `Schema.encodeKeys`), branded structs, suspended schemas, or unions of these—Convex's system fields are carried through the whole encoding chain. Schemas that do not resolve to an object shape at every step (such as `Schema.Class`) are rejected with a descriptive error when the table is defined.
  - **Clients**: decode failures surface as `SchemaError` rather than `ParseError` in `@confect/js` and `@confect/react`, and `@confect/react`'s `useMutation`/`useAction` handles with an `error` schema now resolve to `Result` (v4's replacement for `Either`).
  - **HTTP** is now mounted through the renamed `HttpRouter` module (formerly `HttpApi`). `HttpRouter.make(routes)` takes a single route-registering `Layer` composed from Effect's own `effect/unstable/http` and `effect/unstable/httpapi` modules—`HttpApiBuilder.layer(api)` (with group handler layers supplied via `Layer.provide`; a missing group is a compile-time error), `HttpApiScalar.layer` for docs, `HttpRouter.add` for plain routes, and `HttpRouter.middleware(fn, { global: true })` for middleware, merged with `Layer.mergeAll`. The per-path-prefix record and its `api`/`apiLive`/`middleware`/`scalar` options are gone; Confect registers one catch-all Convex HTTP action at `/`, and plain Convex routes added to the returned router still take precedence. Handlers, middleware, and route-layer construction all run with Confect's Convex-aware `ConfigProvider` in context.
  - **Node actions** use `effect/unstable/process` (`ChildProcessSpawner`) and `@effect/platform-node`'s `NodeServices` in place of `@effect/platform` `Command`/`NodeContext`.
  - **Configuration**: Confect's Convex-aware `ConfigProvider` treats empty-string environment variables as missing values (matching Effect v4's built-in providers), so `Config.withDefault` and `Config.option` recover from them.
  - **CLI**: a malformed `convex.json` now fails codegen with a descriptive error instead of being silently ignored.
  - Confect queries no longer stub the global `Date.now`. Queries run with a `Clock` whose unsafe accessors return constants, so Effect-internal reads (log timestamps, spans) never evict a query from Convex's cache; explicit time reads—`Clock.currentTimeMillis`/`currentTimeNanos` or a raw `Date.now()` call—opt the query out and evict as they honestly should.

### Patch Changes

- Raise the required `effect` peer version to `^4.0.0-beta.100` (from `^4.0.0-beta.99`).

  This is a peer-range-only change with no consumer-visible API consequences. The `beta.100` release only touches `Cron` internals (month/weekday alias normalization, day/weekday rollover, and equality/hashing), CLI error message formatting (`InvalidValue` prefixes), and `Schema.toTaggedUnion` discriminants that Confect doesn't use.

- Raise the required `effect` peer version to `^4.0.0-beta.101` (from `^4.0.0-beta.100`).

  This is a peer-range-only change with no consumer-visible API consequences. The `beta.101` release only touches fiber/concurrency internals (interrupt handling in concurrent traversal, stack frame annotations, `awaitAllChildren` linearization, `interruptibleMask` interrupt delivery), a `MutableList.filter` fix for empty buckets, a `Schema.Struct` required-readonly-field type display simplification, and an `HttpRouter.toWebHandler` middleware type-inference tightening that Confect doesn't need to accommodate.

- Raise the required `effect` peer version to `^4.0.0-beta.102` (from `^4.0.0-beta.101`), and `@confect/server`'s optional `@effect/platform-node` peer version likewise.
- Raise the required `effect` peer version to `^4.0.0-beta.105` (from `^4.0.0-beta.102`), and `@confect/server`'s optional `@effect/platform-node` peer version likewise.

  `beta.103` separates wall-clock time from monotonic elapsed time: `Clock.Clock` now also requires `monotonicTimeNanos` and `monotonicTimeNanosUnsafe`, so a custom `Clock` provided to a Confect function has to supply both. Effects that measure elapsed time—`Effect.timed`, duration metrics, `Sink.withDuration`—read the monotonic accessors instead of the wall clock, and continue to report a zero duration inside queries and mutations, where Confect pins the unsafe accessors to constants to keep Convex's query cache from evicting on every logged span.

  `beta.103` also moves synchronous Effect runs off `setImmediate`/`setTimeout` and onto the microtask queue, which Convex's query and mutation isolate permits. Confect no longer suppresses cooperative fiber yielding for the synchronous work it performs while your modules load—registration and schema-to-validator compilation—and relies on that scheduling instead. Neither the "Can't use `setTimeout` in queries and mutations" crash nor any other consumer-visible behavior changes, but this is the area to look at if module loading starts misbehaving.

  `beta.104` renames Effect's schema error constructors to match their `Data` counterparts, which affects any error schema you declare for a Confect function:

  **Before:**

  ```ts
  export class NoteNotFound extends Schema.TaggedErrorClass<NoteNotFound>()(
    "NoteNotFound",
    { noteId: Id("notes") },
  ) {}
  ```

  **After:**

  ```ts
  export class NoteNotFound extends Schema.TaggedError<NoteNotFound>()(
    "NoteNotFound",
    { noteId: Id("notes") },
  ) {}
  ```

  `Schema.ErrorClass` is likewise now `Schema.Error`; the schema for JavaScript `Error` instances that previously went by `Schema.Error` is now `Schema.ErrorInstance`, and `Schema.ErrorReviver` is now `Schema.ErrorInstanceReviver`. Confect's own error types—`DocumentDecodeError`, `BlobNotFoundError`, and the rest—are unchanged in name, shape, and message.

  `beta.105` restructures how schema validation failures are reported, but not on the path Confect puts you on: decode and encode failures still surface as `Schema.SchemaError` with a formatted `message`, so error text from `@confect/js`, `@confect/react`, and document decoding is unchanged.

- Raise the required `effect` peer version to `^4.0.0-beta.106` (from `^4.0.0-beta.105`), and `@confect/server`'s optional `@effect/platform-node` peer version likewise.

  `beta.106` is a patch-only Effect release. Nothing in Confect's own API changes, and your table, argument, and returns schemas still compile to the same Convex validators.

  One Effect change needs a call-site edit if you derive property-test generators from those schemas: `Schema.toArbitrary` now returns a factory that takes the `fast-check` module instead of returning an arbitrary directly, and `Schema.toArbitraryLazy` and the `{ report: true }` option are gone.

  **Before:**

  ```ts
  const NoteArbitrary = Schema.toArbitrary(Note);
  ```

  **After:**

  ```ts
  import * as FastCheck from "fast-check";

  const NoteArbitrary = Schema.toArbitrary(Note)(FastCheck);
  ```

  HTTP actions written against `HttpRouter` also inherit Effect's stricter multipart handling: a request that exceeds the configured part count, part size, or field size limits now stops being parsed at the limit rather than being read to completion first.

- Raise the required `effect` peer version to `^4.0.0-beta.107` (from `^4.0.0-beta.106`), and `@confect/server`'s optional `@effect/platform-node` peer version likewise.

  `beta.107` is a patch-only Effect release, so no Confect API changes and no call-site edits are needed—upgrade `effect` alongside `@confect/*` and everything you have written keeps compiling. Your table, argument, and returns schemas still produce the same Convex validators.

  Two Effect fixes are worth knowing about if they touch your code. HTTP actions written with `HttpRouter` now collect uploaded file contents far faster on large multipart bodies, and a file part whose stream is cut short—because a parser limit was exceeded or the request body ended early—now fails instead of hanging. Separately, `Duration` values that are equal now hash equally, so a `Duration` used as a `HashMap` key or a `HashSet` member is found regardless of which constructor built it.

- Raise the required `effect` peer version to `^4.0.0-beta.98` (from `^4.0.0-beta.97`).

  `effect`'s `SchemaError` is now exposed as its own public module (`effect/SchemaError`), which changes the import path TypeScript picks when Confect emits `.d.ts` declarations that reference `Schema.SchemaError` (for example in generated `services.d.ts`). Existing `Schema.SchemaError`/`Schema.isSchemaError` usage is unaffected—this is purely a declaration-emit detail that consumers relying on generated types may notice.

- Raise the required `effect` peer version to `^4.0.0-beta.99` (from `^4.0.0-beta.98`).

  This is a peer-range-only change with no consumer-visible API consequences. The `beta.99` release only touches `Graph`, CLI (`Command`/`CliConfig`/wizard mode), `Tool` cloning, Redis script eval, and multipart parser internals that Confect doesn't use.

- Raise the required `effect` peer version to `^4.0.0-rc.108` (from `^4.0.0-beta.107`), and `@confect/server`'s optional `@effect/platform-node` peer version likewise. Effect v4 has left beta for release candidates, so `effect@rc` is now the tag to install alongside `@confect/*`.

  No Confect API changed, and no call-site edits are needed for Confect itself. One Effect change can reach your code: the standalone `effect/SchemaError` module is gone, and `SchemaError` is now exported from `Schema`. Confect still fails decoding with the same error, so this only matters if you name the type when handling it.

  Before:

  ```ts
  import type { SchemaError } from "effect/SchemaError";
  ```

  After:

  ```ts
  import type { SchemaError } from "effect/Schema";
  ```

  Also worth knowing if you serve an `HttpApi`: a query parameter declared as an array now decodes correctly when a request supplies exactly one value for it.

  One internal change rides along. Queries and mutations that run long enough to trigger a cooperative fiber yield now take that yield from Effect's own scheduler, which `rc.108` made usable inside Convex's isolate for the first time. The underlying microtask primitive is identical, so behavior should not change—but it is the thing to look at if a long-running query or mutation regresses on this release.

- Raise the required `effect` peer version to `^4.0.0-rc.109` (from `^4.0.0-rc.108`), and `@confect/server`'s optional `@effect/platform-node` peer version likewise.

  No Confect API changed, and no call-site edits are needed. `rc.109` is a patch release of Effect with nothing removed or renamed, so upgrading is a matter of installing it alongside `@confect/*`.

- 8e4962e: Raise the required `effect` peer version to `^4.0.0-rc.110` (from `^4.0.0-rc.109`), and `@confect/server`'s optional `@effect/platform-node` peer version likewise.

  No Confect API changed, and no call-site edits are needed. `rc.110` is a patch release of Effect with nothing removed or renamed, so upgrading is a matter of installing it alongside `@confect/*`.

- 3f0255c: Build and test against `convex` 1.44.0. The published `convex` peer ranges are unchanged, so no consumer action is required.
- Sync with `main`: this prerelease line now includes all changes released in `@confect/*` 9.2.2–9.2.4—see those versions' changelog entries.
- Sync with `main`: this prerelease line now includes all changes released in `@confect/*` 9.2.5—see that version's changelog entries.
- Sync with `main`: this prerelease line now includes all changes released in `@confect/*` 9.3.0—see that version's changelog entries.
- Sync with `main`: this prerelease line now includes all changes released in `@confect/*` 9.4.0—see that version's changelog entries.

  The `@effect/platform` and `@effect/cli` peer and dependency floors that 9.4.0 raises do not apply here: this line runs on Effect v4, where those packages are not dependencies at all.

- The published type declarations are now emitted by TypeScript 7 rather than TypeScript 6. No API changed, but the declaration text differs in places, so an inferred type printed in your editor or in a type error may read slightly differently than before.

## 10.0.0-next.15

### Patch Changes

- 8e4962e: Raise the required `effect` peer version to `^4.0.0-rc.109` (from `^4.0.0-rc.108`), and `@confect/server`'s optional `@effect/platform-node` peer version likewise.

  No Confect API changed, and no call-site edits are needed. `rc.109` is a patch release of Effect with nothing removed or renamed, so upgrading is a matter of installing it alongside `@confect/*`.

## 10.0.0-next.14

### Patch Changes

- 9d51bd3: Raise the required `effect` peer version to `^4.0.0-rc.108` (from `^4.0.0-beta.107`), and `@confect/server`'s optional `@effect/platform-node` peer version likewise. Effect v4 has left beta for release candidates, so `effect@rc` is now the tag to install alongside `@confect/*`.

  No Confect API changed, and no call-site edits are needed for Confect itself. One Effect change can reach your code: the standalone `effect/SchemaError` module is gone, and `SchemaError` is now exported from `Schema`. Confect still fails decoding with the same error, so this only matters if you name the type when handling it.

  Before:

  ```ts
  import type { SchemaError } from "effect/SchemaError";
  ```

  After:

  ```ts
  import type { SchemaError } from "effect/Schema";
  ```

  Also worth knowing if you serve an `HttpApi`: a query parameter declared as an array now decodes correctly when a request supplies exactly one value for it.

  One internal change rides along. Queries and mutations that run long enough to trigger a cooperative fiber yield now take that yield from Effect's own scheduler, which `rc.108` made usable inside Convex's isolate for the first time. The underlying microtask primitive is identical, so behavior should not change—but it is the thing to look at if a long-running query or mutation regresses on this release.

- a4054ab: The published type declarations are now emitted by TypeScript 7 rather than TypeScript 6. No API changed, but the declaration text differs in places, so an inferred type printed in your editor or in a type error may read slightly differently than before.

## 10.0.0-next.13

### Patch Changes

- 5a73763: Raise the required `effect` peer version to `^4.0.0-beta.107` (from `^4.0.0-beta.106`), and `@confect/server`'s optional `@effect/platform-node` peer version likewise.

  `beta.107` is a patch-only Effect release, so no Confect API changes and no call-site edits are needed—upgrade `effect` alongside `@confect/*` and everything you have written keeps compiling. Your table, argument, and returns schemas still produce the same Convex validators.

  Two Effect fixes are worth knowing about if they touch your code. HTTP actions written with `HttpRouter` now collect uploaded file contents far faster on large multipart bodies, and a file part whose stream is cut short—because a parser limit was exceeded or the request body ended early—now fails instead of hanging. Separately, `Duration` values that are equal now hash equally, so a `Duration` used as a `HashMap` key or a `HashSet` member is found regardless of which constructor built it.

## 10.0.0-next.12

### Patch Changes

- 661ee9b: Raise the required `effect` peer version to `^4.0.0-beta.106` (from `^4.0.0-beta.105`), and `@confect/server`'s optional `@effect/platform-node` peer version likewise.

  `beta.106` is a patch-only Effect release. Nothing in Confect's own API changes, and your table, argument, and returns schemas still compile to the same Convex validators.

  One Effect change needs a call-site edit if you derive property-test generators from those schemas: `Schema.toArbitrary` now returns a factory that takes the `fast-check` module instead of returning an arbitrary directly, and `Schema.toArbitraryLazy` and the `{ report: true }` option are gone.

  **Before:**

  ```ts
  const NoteArbitrary = Schema.toArbitrary(Note);
  ```

  **After:**

  ```ts
  import * as FastCheck from "fast-check";

  const NoteArbitrary = Schema.toArbitrary(Note)(FastCheck);
  ```

  HTTP actions written against `HttpRouter` also inherit Effect's stricter multipart handling: a request that exceeds the configured part count, part size, or field size limits now stops being parsed at the limit rather than being read to completion first.

## 10.0.0-next.11

### Patch Changes

- f782cdd: Raise the required `effect` peer version to `^4.0.0-beta.105` (from `^4.0.0-beta.102`), and `@confect/server`'s optional `@effect/platform-node` peer version likewise.

  `beta.103` separates wall-clock time from monotonic elapsed time: `Clock.Clock` now also requires `monotonicTimeNanos` and `monotonicTimeNanosUnsafe`, so a custom `Clock` provided to a Confect function has to supply both. Effects that measure elapsed time—`Effect.timed`, duration metrics, `Sink.withDuration`—read the monotonic accessors instead of the wall clock, and continue to report a zero duration inside queries and mutations, where Confect pins the unsafe accessors to constants to keep Convex's query cache from evicting on every logged span.

  `beta.103` also moves synchronous Effect runs off `setImmediate`/`setTimeout` and onto the microtask queue, which Convex's query and mutation isolate permits. Confect no longer suppresses cooperative fiber yielding for the synchronous work it performs while your modules load—registration and schema-to-validator compilation—and relies on that scheduling instead. Neither the "Can't use `setTimeout` in queries and mutations" crash nor any other consumer-visible behavior changes, but this is the area to look at if module loading starts misbehaving.

  `beta.104` renames Effect's schema error constructors to match their `Data` counterparts, which affects any error schema you declare for a Confect function:

  **Before:**

  ```ts
  export class NoteNotFound extends Schema.TaggedErrorClass<NoteNotFound>()(
    "NoteNotFound",
    { noteId: Id("notes") },
  ) {}
  ```

  **After:**

  ```ts
  export class NoteNotFound extends Schema.TaggedError<NoteNotFound>()(
    "NoteNotFound",
    { noteId: Id("notes") },
  ) {}
  ```

  `Schema.ErrorClass` is likewise now `Schema.Error`; the schema for JavaScript `Error` instances that previously went by `Schema.Error` is now `Schema.ErrorInstance`, and `Schema.ErrorReviver` is now `Schema.ErrorInstanceReviver`. Confect's own error types—`DocumentDecodeError`, `BlobNotFoundError`, and the rest—are unchanged in name, shape, and message.

  `beta.105` restructures how schema validation failures are reported, but not on the path Confect puts you on: decode and encode failures still surface as `Schema.SchemaError` with a formatted `message`, so error text from `@confect/js`, `@confect/react`, and document decoding is unchanged.

- Sync with `main`: this prerelease line now includes all changes released in `@confect/*` 9.4.0—see that version's changelog entries.

  The `@effect/platform` and `@effect/cli` peer and dependency floors that 9.4.0 raises do not apply here: this line runs on Effect v4, where those packages are not dependencies at all.

## 10.0.0-next.10

### Patch Changes

- Sync with `main`: this prerelease line now includes all changes released in `@confect/*` 9.3.0—see that version's changelog entries.

## 10.0.0-next.9

### Patch Changes

- 0dcc0fb: Raise the required `effect` peer version to `^4.0.0-beta.102` (from `^4.0.0-beta.101`), and `@confect/server`'s optional `@effect/platform-node` peer version likewise.
- 25e8d19: Sync with `main`: this prerelease line now includes all changes released in `@confect/*` 9.2.5—see that version's changelog entries.

## 10.0.0-next.8

### Patch Changes

- 913d0e5: Raise the required `effect` peer version to `^4.0.0-beta.101` (from `^4.0.0-beta.100`).

  This is a peer-range-only change with no consumer-visible API consequences. The `beta.101` release only touches fiber/concurrency internals (interrupt handling in concurrent traversal, stack frame annotations, `awaitAllChildren` linearization, `interruptibleMask` interrupt delivery), a `MutableList.filter` fix for empty buckets, a `Schema.Struct` required-readonly-field type display simplification, and an `HttpRouter.toWebHandler` middleware type-inference tightening that Confect doesn't need to accommodate.

## 10.0.0-next.7

## 10.0.0-next.6

## 10.0.0-next.5

## 10.0.0-next.4

## 10.0.0-next.3

### Patch Changes

- 5b63546: Raise the required `effect` peer version to `^4.0.0-beta.100` (from `^4.0.0-beta.99`).

  This is a peer-range-only change with no consumer-visible API consequences. The `beta.100` release only touches `Cron` internals (month/weekday alias normalization, day/weekday rollover, and equality/hashing), CLI error message formatting (`InvalidValue` prefixes), and `Schema.toTaggedUnion` discriminants that Confect doesn't use.

## 10.0.0-next.2

### Patch Changes

- 35f7515: Raise the required `effect` peer version to `^4.0.0-beta.99` (from `^4.0.0-beta.98`).

  This is a peer-range-only change with no consumer-visible API consequences. The `beta.99` release only touches `Graph`, CLI (`Command`/`CliConfig`/wizard mode), `Tool` cloning, Redis script eval, and multipart parser internals that Confect doesn't use.

- 2aa7541: Sync with `main`: this prerelease line now includes all changes released in `@confect/*` 9.2.2–9.2.4—see those versions' changelog entries.

## 10.0.0-next.1

### Patch Changes

- 4d98ea8: Raise the required `effect` peer version to `^4.0.0-beta.98` (from `^4.0.0-beta.97`).

  `effect`'s `SchemaError` is now exposed as its own public module (`effect/SchemaError`), which changes the import path TypeScript picks when Confect emits `.d.ts` declarations that reference `Schema.SchemaError` (for example in generated `services.d.ts`). Existing `Schema.SchemaError`/`Schema.isSchemaError` usage is unaffected—this is purely a declaration-emit detail that consumers relying on generated types may notice.

- Updated dependencies [4d98ea8]
  - @confect/core@10.0.0-next.1
  - @confect/server@10.0.0-next.1

## 10.0.0-next.0

### Major Changes

- 70e313e: Migrate to Effect v4. All `@confect/*` packages now require `effect@^4.0.0-beta.97`; `@effect/platform` and `@effect/cli` are no longer dependencies (their functionality moved into `effect` core and `effect/unstable/*`).

  Breaking changes for users:
  - **Schemas** follow Effect v4's Schema API: `Schema.Union([a, b])` (array form), `Schema.Literals([...])` for literal unions, `Schema.optionalKey` in place of `optionalWith({ exact: true })`, `Schema.TaggedErrorClass` in place of `Schema.TaggedError`, and checks like `Schema.String.check(Schema.isMaxLength(...))` in place of piped filters.
  - **Option-returning functions** must use a codec with a serializable encoded form, such as `Schema.OptionFromNullOr(...)`—v4's `Schema.Option` encodes to an `Option` instance, which is not a Convex value.
  - **Table schemas** may now be transformations (`Schema.decodeTo` chains, `Schema.encodeKeys`), branded structs, suspended schemas, or unions of these—Convex's system fields are carried through the whole encoding chain. Schemas that do not resolve to an object shape at every step (such as `Schema.Class`) are rejected with a descriptive error when the table is defined.
  - **Clients**: decode failures surface as `SchemaError` rather than `ParseError` in `@confect/js` and `@confect/react`, and `@confect/react`'s `useMutation`/`useAction` handles with an `error` schema now resolve to `Result` (v4's replacement for `Either`).
  - **HTTP** is now mounted through the renamed `HttpRouter` module (formerly `HttpApi`). `HttpRouter.make(routes)` takes a single route-registering `Layer` composed from Effect's own `effect/unstable/http` and `effect/unstable/httpapi` modules—`HttpApiBuilder.layer(api)` (with group handler layers supplied via `Layer.provide`; a missing group is a compile-time error), `HttpApiScalar.layer` for docs, `HttpRouter.add` for plain routes, and `HttpRouter.middleware(fn, { global: true })` for middleware, merged with `Layer.mergeAll`. The per-path-prefix record and its `api`/`apiLive`/`middleware`/`scalar` options are gone; Confect registers one catch-all Convex HTTP action at `/`, and plain Convex routes added to the returned router still take precedence. Handlers, middleware, and route-layer construction all run with Confect's Convex-aware `ConfigProvider` in context.
  - **Node actions** use `effect/unstable/process` (`ChildProcessSpawner`) and `@effect/platform-node`'s `NodeServices` in place of `@effect/platform` `Command`/`NodeContext`.
  - **Configuration**: Confect's Convex-aware `ConfigProvider` treats empty-string environment variables as missing values (matching Effect v4's built-in providers), so `Config.withDefault` and `Config.option` recover from them.
  - **CLI**: a malformed `convex.json` now fails codegen with a descriptive error instead of being silently ignored.
  - Confect queries no longer stub the global `Date.now`. Queries run with a `Clock` whose unsafe accessors return constants, so Effect-internal reads (log timestamps, spans) never evict a query from Convex's cache; explicit time reads—`Clock.currentTimeMillis`/`currentTimeNanos` or a raw `Date.now()` call—opt the query out and evict as they honestly should.

### Patch Changes

- Updated dependencies [70e313e]
  - @confect/core@10.0.0-next.0
  - @confect/server@10.0.0-next.0

## 9.4.2

## 9.4.1

### Patch Changes

- a4054ab: The published type declarations are now emitted by TypeScript 7 rather than TypeScript 6. No API changed, but the declaration text differs in places, so an inferred type printed in your editor or in a type error may read slightly differently than before.

## 9.4.0

### Minor Changes

- 5ac7a74: Support Windows. `confect codegen` and `confect dev` now run natively on Windows, alongside Linux and macOS.

  Previously, generated files under `confect/_generated/` and `convex/` were written with Windows path separators in their `import` statements (`import databaseSchema from "..\_generated\schema";`). Because `\_` and `\s` are identity escapes, that specifier silently reads as `.._generatedschema` rather than failing to parse—so every generated file broke with an unresolved-module error pointing at a path that appears nowhere in the source. Generated import specifiers are now always `/`-separated regardless of the platform that ran codegen, so the same generated files are produced—and stay byte-identical—on every OS.

  Convex's own [local deployments](https://docs.convex.dev/cli/local-deployments) (anonymous development and self-hosting) still require WSL or Docker on Windows, because Convex publishes no Windows build of `convex-local-backend`. Developing against a Convex cloud deployment is unaffected.

### Patch Changes

- 0526b5f: Raise `@confect/server`'s `@effect/platform` peer dependency floor to `^0.97.1`, and its optional `@effect/platform-node` peer to `^0.108.1`. If you are on `@effect/platform` 0.96.x, upgrade it alongside this release: the Effect ecosystem treats each `0.x` minor as its own compatibility line, so a project resolving both 0.96 and 0.97 gets duplicate-package type errors rather than a working install.

  `@confect/cli` moves its own dependencies onto the same line—`@effect/cli` `^0.77.0`, `@effect/platform` `^0.97.1`, `@effect/platform-node` `^0.108.1`, `@effect/printer` and `@effect/printer-ansi` `^0.51.0`, and `exsolve` `^1.1.1`. No action is needed unless you depend on those packages directly.

## 9.3.0

## 9.2.5

## 9.2.4

## 9.2.3

### Patch Changes

- 879a200: Widen the accepted `esbuild` version range from `^0.27.3` to `0.27.0 - 0.27.3 || ^0.27.5 || ^0.28.0`.

  The new range admits esbuild 0.27.0–0.27.2 (so package managers can dedupe against `convex`'s exact `0.27.0` pin) and the 0.28.x line, while explicitly excluding 0.27.4. That release has a metafile regression (fixed upstream in 0.27.5) that deadlocks esbuild's service on the first build error, hanging every subsequent bundle—which meant `confect dev` would stop rebuilding after a single failed build. Previously, the `^0.27.3` range allowed 0.27.4 to be installed.
  - @confect/core@9.2.3
  - @confect/server@9.2.3

## 9.2.2

### Patch Changes

- Updated dependencies [7e7b2a4]
  - @confect/server@9.2.2
  - @confect/core@9.2.2

## 9.2.1

### Patch Changes

- 060385d: Fix `confect codegen` and `confect dev` failing to load `convex/convex.config.ts` when an installed component's own definition installs other components (e.g. `@convex-dev/resend`, which nests rate-limiter and workpool components).

  Previously, evaluating the config threw "Component definition does not have the required componentDefinitionPath property. This code only works in Convex runtime." Component definitions are now recognized recursively, so components may nest other components to any depth.
  - @confect/core@9.2.1
  - @confect/server@9.2.1

## 9.2.0

### Minor Changes

- 9462f11: Generate a typed Convex components registry at `confect/_generated/components.ts`

  `confect codegen` and `confect dev` now evaluate `convex/convex.config.ts` and generate a typed `components` registry with one entry per installed component (`app.use(...)`). Import it from anywhere in your `confect/` directory to pass typed component references to component clients:

  ```ts
  import { components } from "./_generated/components";

  const pool = new Workpool(components.workpool, { maxParallelism: 3 });
  ```

  Previously the only typed registry was the `components` export of `convex/_generated/api`, which cannot be imported from a Confect impl's import graph: `confect codegen` bundles and evaluates each impl, and `convex/_generated/api` doesn't exist yet at that point (Convex generates it from the `convex/` modules Confect codegen itself produces). The workaround—`componentsGeneric().workpool as unknown as ComponentApi`—required an unsafe cast at every call site.

  Each entry is typed with the `ComponentApi` type that component packages export from `_generated/component.js` (the convention Convex's own codegen uses), so no cast is needed. Components installed from npm are typed via their package specifier; locally-defined components are typed via a relative path. Edits to `convex.config.ts` re-run codegen in `confect dev`.

### Patch Changes

- @confect/core@9.2.0
- @confect/server@9.2.0

## 9.1.5

### Patch Changes

- 101a11c: Bundle workspace dependencies whose `exports` declare only the `import` condition

  `confect codegen` and `confect dev` now bundle first-party workspace dependencies that are ESM-only—those whose `package.json` `exports` map declares the `import` condition but no `require`/`default`. Previously such a dependency was silently left external and then failed to load, breaking codegen and dev for any project that imported it.

  When a workspace dependency genuinely can't be resolved, you now get a clear build warning naming the dependency instead of an opaque failure later on.
  - @confect/core@9.1.5
  - @confect/server@9.1.5

## 9.1.4

### Patch Changes

- cc44c2e: Fix `confect codegen` and `confect dev` failing with `ERR_MODULE_NOT_FOUND` when your spec or impl files import a workspace package from the same monorepo.

  Codegen now handles workspace dependencies whose compiled output uses extensionless or directory-style relative imports—output that already works everywhere else (Vite, esbuild, Vitest). You no longer need extension-rewriting tooling such as `tsc-alias` or `rewriteRelativeImportExtensions` just to make codegen succeed.
  - @confect/core@9.1.4
  - @confect/server@9.1.4

## 9.1.3

### Patch Changes

- 8d63382: Fix `TS7056` ("inferred type … exceeds the maximum length the compiler will serialize") when compiling a Confect backend with declaration emit.

  Enabling `composite`/`declaration` on a project that included your generated `confect/_generated` modules failed with `TS7056` once the backend had more than a handful of tables and functions. This prevented a Confect backend from being a referenced/composite TypeScript project—every consumer had to pull in and recompile its source, hurting editor responsiveness and incremental typecheck times in larger workspaces.

  Regenerating your backend (`confect codegen`) now produces `_generated` modules that emit declarations cleanly, so you can turn on `composite`/`declaration` for the backend and have downstream packages depend on it via project references (`.d.ts`) instead of source.

- Updated dependencies [8d63382]
  - @confect/core@9.1.3
  - @confect/server@9.1.3

## 9.1.2

### Patch Changes

- Updated dependencies [e2bb5ef]
  - @confect/server@9.1.2
  - @confect/core@9.1.2

## 9.1.1

### Patch Changes

- 308b347: Fix codegen emitting an invalid `interface … extends Document.Document<…>` in `_generated/docs.ts` for tables whose document type is not a single object.

  `Document.Document<Schema, Table>` is a type alias that resolves to whatever the table's schema is, so for a `Schema.Union` table (or any non-object document: branded primitives, `Schema.transform` results, …) it resolves to a union. An `interface` cannot extend a union, so the generated `XDoc` tripped `TS2312` and collapsed to an unusable type, which then broke every reader/writer helper that printed it.

  Codegen now emits a `type` alias per table—`export type NotesDoc = Document.Document<typeof schemaDefinition, "notes">;`—which keeps the named document type (so declaration emit still prints `NotesDoc` rather than the expanded row) while supporting every document shape. Runtime behaviour is unchanged.

- Updated dependencies [308b347]
  - @confect/server@9.1.1
  - @confect/core@9.1.1

## 9.1.0

### Minor Changes

- 8bbde87: Make Confect's public types declaration-emittable, fixing `TS7056` under `tsc --build` with `composite`/`declaration` (e.g. consuming a Confect backend as a referenced TypeScript project).

  The schema-generic service tags (`DatabaseReader`, `DatabaseWriter`, `VectorSearch`, `QueryCtx`/`MutationCtx`/`ActionCtx`) now back their `Context.GenericTag` with named generic interfaces, and codegen annotates the `_generated/services.ts` exports with the corresponding tag aliases—so declaration emit prints the names by reference instead of re-expanding the whole data model (the example backend's `services.d.ts` drops from ~307 KB to ~5.6 KB).

  Codegen also emits `_generated/docs.ts`—a nominal `interface` per table plus a `Docs` registry—threaded into the reader/writer tags via the `Document.Document<Schema, Table>` helper, so query/mutation helpers print named document types (e.g. `NotesDoc`) with no added annotations. Runtime behaviour is unchanged.

### Patch Changes

- Updated dependencies [8bbde87]
- Updated dependencies [4d8a568]
  - @confect/server@9.1.0
  - @confect/core@9.1.0

## 9.0.2

### Patch Changes

- Updated dependencies [dd33006]
  - @confect/server@9.0.2
  - @confect/core@9.0.2

## 9.0.1

### Patch Changes

- 445ea9b: Loosen and align dependency ranges across all packages:
  - The `convex` peer dependency is now `^1.32.0` in every package (previously pinned exactly to `1.39.1`, or `^1.30.0` in `@confect/react`). The range is validated against convex 1.32.0 through 1.40.0.
  - `@confect/server`'s `@effect/platform-node` peer dependency is now optional—it is only needed when using the `@confect/server/node` entrypoint.
  - `@confect/cli` now uses caret ranges for its `@effect/platform` and `@effect/platform-node` dependencies so they can deduplicate with the versions resolved for `@confect/server`, and no longer declares an unused direct dependency on `@effect/platform-node-shared`.
  - `@confect/test` now accepts any `convex-test` release in `>=0.0.50 <0.1.0` instead of exactly 0.0.50.

- Updated dependencies [445ea9b]
  - @confect/core@9.0.1
  - @confect/server@9.0.1

## 9.0.0

### Major Changes

- a905072: Rearchitect Confect so that cold-starting a Convex function only evaluates its own group's module graph, cutting cold-start execution time on large projects. The change touches how you author tables, specs, and impls, and removes the project-wide aggregation that used to make every function evaluate every other function's code—and every table's schema—the first time it ran.

  Convex bundles a deployment into a single artifact, but a function's cold start only _evaluates_ the module graph reachable from its own entry point. Previously, all impls were assembled into a single root `confect/impl.ts` that every generated `convex/` module imported, so cold-starting any one query, mutation, or action transitively evaluated the impl of every other function in the project, plus every function spec and every table schema, at module-load time. Cold-start execution time scaled with the size of the whole project. In v9, `confect codegen` emits one registry per group and each generated `convex/` module imports only its own group—so a function's cold-start work scales with its own group, not the project.

  ### Filesystem-driven groups

  Your API is now authored as colocated `*.spec.ts`/`*.impl.ts` pairs, one pair per group, and **the file's path within `confect/` is the group's name** (its stem for top-level groups, the dot-joined directory path for nested groups). `GroupSpec.make()` and `GroupSpec.makeNode()` no longer take a name argument.
  - Each `*.spec.ts` `export default`s its `GroupSpec` (named co-exports like error classes are still allowed).
  - Each `*.impl.ts` default-imports its sibling spec, passes it to `FunctionImpl.make`/`GroupImpl.make`, and ends the layer pipeline with `GroupImpl.finalize`—a compile-time completeness check that only typechecks once every function the spec declares has a `FunctionImpl` provided.
  - The root `confect/spec.ts`, `confect/impl.ts`, `confect/nodeSpec.ts`, and `confect/nodeImpl.ts` files are gone, along with `Impl.make` and `Impl.finalize`. `confect codegen` deletes any of these (and the stale aggregate `_generated/registeredFunctions.ts`/`_generated/nodeRegisteredFunctions.ts`) on upgrade.

  ### Tables are the source of truth, named by their filename

  Your schema now lives entirely in `confect/tables/`, one `Table` per file, and **the filename is the table name**—`confect/tables/notes.ts` defines the `notes` table. `Table.make` no longer takes a name argument. The user-authored `confect/schema.ts` is removed; codegen scans `confect/tables/*.ts` and generates everything else.

  Each table file is a default-export-only module, and its field schema is wrapped in a `() =>` callback so it is built lazily—a function only pays a table's schema-construction cost at cold start for tables it actually reads.

  ```ts confect/tables/notes.ts
  import { Table } from "@confect/server";
  import { Schema } from "effect";
  import { Id } from "../_generated/id";

  export default Table.make(() =>
    Schema.Struct({
      userId: Schema.optional(Id("users")),
      text: Schema.String,
    }),
  );
  ```

  Codegen emits, alongside it:
  - `_generated/schema.ts`—the runtime `DatabaseSchema`. Never imports `convex/server`, so a runtime cold start no longer evaluates `defineSchema(...)`.
  - `_generated/convexSchema.ts`—the Convex deploy `SchemaDefinition`, re-exported from `convex/schema.ts`.
  - `_generated/id.ts`—a type-safe `Id` constructor whose argument is constrained to your table names. Use `Id("notes")` everywhere you previously wrote `GenericId.GenericId("notes")`; cross-table `_id` typos are now caught at compile time.
  - `_generated/tables/<name>.ts`—a thin wrapper that binds the filename to the table. Read a table's `Doc`, `Fields`, and `tableName` from this wrapper (`import notes from "../_generated/tables/notes"`), not from `confect/tables/`.

  A bound table's `name` property is renamed to `tableName` (avoiding a collision with `Function.prototype.name`).

  ### Specs and impls: lazy schemas, and impls take the `DatabaseSchema`

  `FunctionSpec.*` constructors now take `args`, `returns`, and the optional `error` as `() => Schema` thunks, so importing a spec builds no schemas until a function is invoked. `FunctionImpl.make` and `GroupImpl.make` take the runtime `DatabaseSchema` (the default export of `_generated/schema`) as their first argument instead of the whole `Api`—which keeps the project-wide spec graph out of a function's cold-start module graph. The `Api` module (`Api.make`, the `Api` type) and the generated `_generated/api.ts`/`_generated/nodeApi.ts` files are removed.

  **Before:**

  ```ts confect/notes.spec.ts
  export const notes = GroupSpec.make("notes").addFunction(
    FunctionSpec.publicQuery({
      name: "list",
      args: Schema.Struct({}),
      returns: Schema.Array(Notes.Doc),
    }),
  );
  ```

  ```ts confect/notes.impl.ts
  const list = FunctionImpl.make(api, "notes", "list", handler);
  export const notes = GroupImpl.make(api, "notes").pipe(Layer.provide(list));
  ```

  **After:**

  ```ts confect/notes.spec.ts
  import notes from "./_generated/tables/notes";

  export default GroupSpec.make().addFunction(
    FunctionSpec.publicQuery({
      name: "list",
      args: () => Schema.Struct({}),
      returns: () => Schema.Array(notes.Doc),
    }),
  );
  ```

  ```ts confect/notes.impl.ts
  import databaseSchema from "./_generated/schema";
  import notes from "./notes.spec";

  const list = FunctionImpl.make(databaseSchema, notes, "list", handler);
  export default GroupImpl.make(databaseSchema, notes).pipe(
    Layer.provide(list),
    GroupImpl.finalize,
  );
  ```

  ### Node functions are first-class

  A group's runtime is now declared solely by its spec—`GroupSpec.makeNode()` for a Node action group, `GroupSpec.make()` otherwise—mirroring vanilla Convex's per-file `"use node"` directive. The separate `node` namespace is gone: Node specs/impls are ordinary colocated pairs that can live anywhere in `confect/`, and codegen emits the `"use node"` directive based on the spec.
  - A Node group at `confect/email.spec.ts` is now reached at `refs.public.email.send` instead of `refs.public.node.email.send`.
  - `@confect/core` removes `Spec.makeNode`, `Spec.merge`, and `Spec.isConvexSpec`/`Spec.isNodeSpec`; `Spec.make()` is a single mixed-runtime container and `Refs.make(spec)` takes one argument. `GroupSpec.makeNode()`, `FunctionSpec.publicNodeAction()`/`internalNodeAction()` are unchanged.

  ### Less work at cold start

  Confect's own packages now import Effect from its submodule paths (`import * as Schema from "effect/Schema"`) instead of the `"effect"` barrel. A barrel import of a namespace re-export pulls the entire namespace into the module graph a function evaluates at cold start, even when only a small part is used; importing the submodule path evaluates only what's needed. On a minimal function this cut cold-start module-evaluation time by ~35%. This is an internal change with no effect on your code—but to get the full win, import Effect from its submodule paths in your own `confect/` files too, since a single barrel import anywhere in a function's module graph re-pins the whole namespace.

  ### Stable React hook results

  `@confect/react` hooks now hold stable identities across renders, matching Convex's own hooks. `useQuery` memoizes the decoded `QueryResult` by the (referentially stable) Convex result, so unchanged data keeps the same `QueryResult` instead of a fresh one each render—fixing effect/memo loops (including `Maximum update depth exceeded`) for code that derives off the result. `useMutation` and `useAction` return a stable `useCallback`, and `Ref.getFunctionReference` caches the Convex function reference per function name.

  ### Codegen robustness

  The codegen bundler now uses [`bundle-require`](https://github.com/egoist/bundle-require), so impls may import third-party packages and use `tsconfig.json` `paths` aliases (`~/*`, `@/*`, …) for their own source. A parent `confect/{path}.spec.ts` may now declare functions alongside a sibling `confect/{path}/` subdirectory of further specs, and codegen reports a clear error on a name collision between the two.

  ### Migration
  1. **Tables.** Delete `confect/schema.ts`. Rename each table file to a valid JS identifier (e.g. `confect/tables/notes.ts`); the basename becomes the table name. Drop the name argument from `Table.make`, wrap the field struct in `() =>`, and replace `GenericId.GenericId("x")` with `Id("x")` from `_generated/id`. If you read `table.name` off a bound table, rename it to `table.tableName`.
  2. **Specs.** Split each group into a colocated `*.spec.ts` that `export default`s `GroupSpec.make()` (no name). Wrap every `args`/`returns`/`error` in `() =>`. Import a table's `Doc`/`Fields` from its wrapper, `import notes from "./_generated/tables/notes"`.
  3. **Impls.** In each `*.impl.ts`, default-import the sibling spec, import `databaseSchema` from `_generated/schema`, pass it to `FunctionImpl.make`/`GroupImpl.make` in place of `api`, end the pipeline with `GroupImpl.finalize`, and `export default` it. Delete the root `confect/spec.ts`, `impl.ts`, `nodeSpec.ts`, and `nodeImpl.ts` (codegen will also remove them).
  4. **Node groups.** Move any `confect/node/<path>` files anywhere you like under `confect/`; the `node/` directory no longer has special meaning. Drop the `node` segment from call sites (`refs.public.node.<group>` → `refs.public.<group>`) and replace `Refs.make(spec, nodeSpec)` with `Refs.make(spec)`.
  5. **Tests.** If you use `@confect/test`, import `confectSchema` from `_generated/schema`, import the generated `convexSchema` from `_generated/convexSchema`, and pass `convexSchema` as the new second argument to `TestConfect.layer`.
  6. **Optional.** Adopt submodule Effect imports (`import * as Schema from "effect/Schema"`) in your own `confect/` files for the full cold-start savings.
  7. Run `confect codegen`. It re-emits the entire `convex/` tree and `confect/_generated/`, deleting any stale files from earlier versions.

### Patch Changes

- ecb3b69: Package `@confect/cli` as a binary-only package: the `.` export—along with the `main`, `module`, and `types` fields—is removed, and no type declarations are published.

  `@confect/cli` has no public API; its entry module is the `confect` bin script itself. The removed `.` export was both broken (it pointed at `./dist/index.js`, while the build emits `./dist/index.mjs`) and hazardous (importing the entry module would have executed the CLI, since the script runs at module top level). Nothing changes for the supported usage: running the `confect` binary.

- Updated dependencies [9eec71c]
- Updated dependencies [a905072]
  - @confect/core@9.0.0
  - @confect/server@9.0.0

## 9.0.0-next.10

### Patch Changes

- ecb3b69: Package `@confect/cli` as a binary-only package: the `.` export—along with the `main`, `module`, and `types` fields—is removed, and no type declarations are published.

  `@confect/cli` has no public API; its entry module is the `confect` bin script itself. The removed `.` export was both broken (it pointed at `./dist/index.js`, while the build emits `./dist/index.mjs`) and hazardous (importing the entry module would have executed the CLI, since the script runs at module top level). Nothing changes for the supported usage: running the `confect` binary.

- Updated dependencies [9eec71c]
  - @confect/core@9.0.0-next.10
  - @confect/server@9.0.0-next.10

## 9.0.0-next.9

### Major Changes

- 4894959: Make Node-runtime functions first-class and remove the separate `node` namespace.

  A function group's runtime is now declared solely by its spec—`GroupSpec.makeNode()` for a Node action group, `GroupSpec.make()` for a Convex group—exactly like vanilla Convex's per-file `"use node"` directive. The `confect/node/` directory is no longer special: Node specs/impls are ordinary colocated `.spec.ts`/`.impl.ts` pairs that can live anywhere in `confect/`, and codegen emits the `"use node"` directive into the generated `convex/` module based on the spec. This is safe because v9's per-group registries already isolate each Convex function's bundle from every other group's impl, so Node-only code can no longer leak into a Convex-runtime bundle regardless of namespace.

  ### Why

  The `node` namespace existed only because the pre-v9 architecture aggregated every function's impl into one module that all generated `convex/` modules imported; Node functions had to be quarantined into a separate spec/impl/registry tree so Convex-runtime functions wouldn't transitively import Node-only code. v9's per-group isolation removed that constraint, so the namespace was no longer load-bearing—only ergonomic overhead that diverged from vanilla Convex (which identifies Node modules per-file, with no directory requirement).

  ### Breaking changes
  - **API namespace removed.** A Node group at `confect/email.spec.ts` is now referenced as `refs.public.email.send` instead of `refs.public.node.email.send`. Node groups are ordinary groups in the refs tree, nesting preserved like any other group.
  - **Generated layout changed.** Node modules are emitted at `convex/<path>.ts` (carrying `"use node"`) instead of `convex/node/<path>.ts`, and their registries at `confect/_generated/registeredFunctions/<path>.ts`. The single assembled `confect/_generated/spec.ts` now contains every group regardless of runtime; `confect/_generated/nodeSpec.ts` is no longer generated (codegen deletes any stale copy on upgrade).
  - **`@confect/core` API.** Removed `Spec.makeNode`, `Spec.merge`, and `Spec.isConvexSpec`/`Spec.isNodeSpec`. `Spec` is now a single mixed-runtime container (`Spec.make()` accepts groups of any runtime). `Refs.make(spec)` takes a single argument (the unified spec) instead of `(convexSpec, nodeSpec)`. `GroupSpec.makeNode()`/`makeNodeAt()` and `FunctionSpec.publicNodeAction()`/`internalNodeAction()` are unchanged; `GroupSpec` subgroups may now be of any runtime (a group is just a namespace for its children).

  ### Migration
  1. Move any `confect/node/<path>.spec.ts`/`.impl.ts` files to wherever you want them under `confect/` (e.g. `confect/<path>.spec.ts`); the `node/` directory has no special meaning anymore. Their specs already use `GroupSpec.makeNode()`, so no spec-body change is needed—only fix the impl's relative import of `_generated/schema` if its depth changed.
  2. Update call sites to drop the `node` segment: `refs.public.node.<group>.<fn>` → `refs.public.<group>.<fn>`.
  3. Replace `Refs.make(spec, nodeSpec)` with `Refs.make(spec)` (codegen does this for `_generated/refs.ts` automatically).
  4. Run `confect codegen`. The `convex/` tree and `confect/_generated/` are re-emitted; the stale `_generated/nodeSpec.ts` is removed.

### Patch Changes

- Updated dependencies [4894959]
  - @confect/core@9.0.0-next.9
  - @confect/server@9.0.0-next.9

## 9.0.0-next.8

### Patch Changes

- 3fec285: Import Effect from its submodule paths internally to shrink per-function cold-start bundles.

  Confect's packages now import Effect modules from their submodule paths (`import * as Schema from "effect/Schema"`) instead of the `"effect"` barrel (`import { Schema } from "effect"`).

  ### Why

  A barrel import of a namespace re-export defeats esbuild's tree-shaking: accessing `Schema.X` from `import { Schema } from "effect"` retains the _entire_ `Schema` namespace, because the bundler can't prune property access on the barrel's `export * as Schema`. So every Convex function's cold-start bundle was pulling all of `effect/Schema` and `effect/Stream`—and, transitively through Schema's `Arbitrary`, `fast-check`—whether the function used them or not.

  Importing from the submodule path tree-shakes normally. On a minimal function this cut the bundle esbuild produces by ~54% (the `effect/Schema` module alone by ~75%) and its cold-start module-evaluation time by ~35%, with `fast-check` dropped entirely. This is also the import style Effect v4 recommends, so it's forward-compatible. A `no-restricted-imports` ESLint rule now enforces it across the codebase (type-only imports and `@effect/vitest` are exempt).

  No API changes—your existing code keeps working.

  ### Getting the full win in your own code

  This change shrinks the Confect code in every function bundle, but a function's bundle also includes your own `confect/tables/*` and `*.spec.ts` files. esbuild retains the union across all importers, so a single barrel import anywhere in a function's module graph re-pins the whole `effect/Schema` namespace and undoes the reduction. To get the full bundle/cold-start savings, import Effect from its submodule paths in your own Confect files too:

  ```diff
  - import { Schema } from "effect";
  + import * as Schema from "effect/Schema";
  ```

  Bare helpers (`pipe`, `flow`, `identity`) come from `"effect/Function"`.

- Updated dependencies [3fec285]
  - @confect/core@9.0.0-next.8
  - @confect/server@9.0.0-next.8

## 9.0.0-next.7

### Patch Changes

- Updated dependencies [5d19484]
  - @confect/core@9.0.0-next.7
  - @confect/server@9.0.0-next.7

## 9.0.0-next.6

### Major Changes

- 46045a9: Reduce per-function cold-start cost: make `FunctionSpec` schemas lazy and keep each Convex function's bundle scoped to its own group.

  Previously, loading a single Convex function still paid for the whole project—importing the codegen-assembled `_generated/spec.ts` ran `Schema.Struct(...)`/`Schema.Array(...)` for every function at module load, and each per-function bundle transitively imported `_generated/api.ts` → `_generated/spec.ts` (every spec). A function's cold-start cost now scales with its own group rather than the size of the project.

  ### Lazy `FunctionSpec` schemas

  `FunctionSpec.*` (`publicQuery`/`internalQuery`/`publicMutation`/`internalMutation`/`publicAction`/`internalAction`/`publicNodeAction`/`internalNodeAction`) takes `args`, `returns`, and (optional) `error` as `() => Schema` thunks instead of bare schemas. The resulting provenance exposes them as sync lazy memoised getters (the same pattern `Table.make` uses), so importing `_generated/spec.ts` builds no schemas—construction is deferred to the first invocation that compiles validators or runs a codec.

  Migration—wrap each schema in `() =>`:

  ```diff
    FunctionSpec.publicQuery({
      name: "list",
  -   args: Schema.Struct({}),
  -   returns: Schema.Array(notes.Doc),
  +   args: () => Schema.Struct({}),
  +   returns: () => Schema.Array(notes.Doc),
    })
  ```

  ### Impls take the `DatabaseSchema`, and group paths resolve impl-side

  `FunctionImpl.make` and `GroupImpl.make` now take the runtime `DatabaseSchema` (the default export of `_generated/schema.ts`) as their first argument instead of the whole `Api`. The handler's ctx-service types only ever depended on the database schema, and switching impls to import `_generated/schema` instead of `_generated/api` removes `_generated/spec.ts` (and the function specs it transitively imports) from every per-function bundle.

  Each function also registers under a flat, single-segment key into a fresh, isolated `Registry` provided per group by `RegisteredFunctions.buildForGroup` (and the CLI's impl validation), so no group-path lookup against `api.spec` is needed. As a result `Spec#addPath`, `Spec#paths`, and `Api.resolveGroupPathUnsafe` are removed; `GroupImpl`/`FunctionImpl` drop their group-path type parameter; and the codegen-emitted `_generated/spec.ts`/`nodeSpec.ts` no longer contain a `.addPath(...)` chain (the `.addAt(...)`/`.addGroupAt(...)` assembly tree that `Refs.make` consumes is unchanged).

  Migration—in each `*.impl.ts`, import the database schema and pass it where you passed `api`/`nodeApi`:

  ```diff
  - import api from "../_generated/api";        // (or nodeApi from "../_generated/nodeApi")
  + import databaseSchema from "../_generated/schema";

  - const insert = FunctionImpl.make(api, notes, "insert", handler);
  + const insert = FunctionImpl.make(databaseSchema, notes, "insert", handler);

  - export default GroupImpl.make(api, notes).pipe(Layer.provide(insert), GroupImpl.finalize);
  + export default GroupImpl.make(databaseSchema, notes).pipe(Layer.provide(insert), GroupImpl.finalize);
  ```

  Node impls migrate identically (from `nodeApi` to the same `_generated/schema`); only their specs differ (`GroupSpec.makeNode()`). Hand-rolled tests that built a `Spec` via `.addPath(group, "dot.path")` should drop those calls.

  ### `buildForGroup` and the generated registries

  `RegisteredFunctions.buildForGroup` takes the `DatabaseSchema` value plus the group's own `GroupSpec` as a single type argument (`buildForGroup<typeof groupSpec>(…)`, returning `RegisteredFunctionsForGroupSpec<Group>`); the `api`/`groupPath` parameters and the `ForGroupPath` dot-path navigation are gone. `RegisteredConvexFunction.make`/`RegisteredNodeFunction.make` take the `DatabaseSchema` rather than the `Api`. Each `_generated/registeredFunctions/{path}.ts` imports the runtime schema and references its group's leaf spec **type-only** (`typeof import("…/{group}.spec")["default"]`), so it never imports a spec module at runtime.

  ### `_generated/api.ts`/`nodeApi.ts` are no longer emitted, and `Api` is removed

  Nothing imports them anymore, so `confect codegen` no longer emits `_generated/api.ts`/`_generated/nodeApi.ts` and deletes any copies left over from earlier versions. The `Api` module itself (`@confect/server/Api`—`Api.make`, the `Api` type, `Api.resolveGroupPathUnsafe`, etc.) is **removed entirely**: impls and the generated registries take the `DatabaseSchema` value and the spec directly, so the combined database-schema-plus-spec `Api` is no longer used anywhere.

  ### Net effect

  A function's `convex/{path}.ts` bundle now imports only its own group's registry → its own `.impl` + `_generated/schema` (table schemas, built lazily) + its own group's spec. No `_generated/api.ts`, no project-wide `_generated/spec.ts`, and no sibling-group impls/specs. Re-run `confect codegen` after upgrading.

- 762f7eb: Split the deploy-time Convex schema from the runtime `DatabaseSchema`, make `confect/tables/` the single source of truth—including the table name, which is now derived from the filename—and make per-table schema construction lazy.

  Previously, `confect/schema.ts` was user-authored and `DatabaseSchema` carried a `convexSchemaDefinition` field that was eagerly rebuilt on every `.addTable(...)`. That field was an `O(n²)` allocation for `n` tables, and it forced both the deploy CLI (which only needs `defineSchema(...)`) and the runtime (which only needs the table codec lookup) through the same module—so any runtime function bundle dragged in `convex/server`'s `defineSchema`. Issue 1.

  Codegen now scans `confect/tables/*.ts` (every file must default-export a `Table`) and emits two siblings:
  - `confect/_generated/schema.ts`—the runtime `DatabaseSchema`, consumed by `_generated/api.ts`. Imports `@confect/server` but never `convex/server`.
  - `confect/_generated/convexSchema.ts`—the Convex deploy `SchemaDefinition`, re-exported one-line from `convex/schema.ts`. Imports `convex/server` but never `@confect/server`.

  The `convexSchemaDefinition` field is removed from `DatabaseSchema` and `Api`. `TestConfect.layer` now takes the Convex schema definition as a separate argument so it can stay aligned with the deploy artifact without bringing the runtime schema along for the ride.

  ### Filename-derived table names

  The table name is now derived from the file's basename—`confect/tables/notes.ts` defines a table called `notes`. `Table.make` no longer accepts a name argument and returns an _unnamed_ `Table` value; codegen invokes that value with the filename to produce the bound table.

  This eliminates a class of subtle infelicities: the file basename and the table name can never drift out of sync, cross-table `_id` references are type-constrained against the actual set of declared tables (catching typos at compile time), and ESM cycle hazards for mutual cross-table `Id` references are gone because authoring files no longer transitively import each other.

  Codegen now emits two new sets of files alongside `_generated/schema.ts` and `_generated/convexSchema.ts`:
  - `confect/_generated/id.ts`—a single `Id` constructor whose argument is type-constrained to the union of your table names. Use `Id("notes")` everywhere you previously wrote `GenericId.GenericId("notes")`.
  - `confect/_generated/tables/<name>.ts`—one thin wrapper per table that binds the unnamed value from `confect/tables/<name>.ts` to its filename. This is what other modules (specs, impls, HTTP handlers) default-import to reach a table's `Doc`, `Fields`, and `tableName`.

  Table filenames must be valid JS identifiers, may not start with `_` (Convex reserves underscore-prefixed names for system tables), and may not collide with reserved JS keywords like `import.ts`. Pick a casing convention you like—Confect's example code uses `snake_case` (`notes.ts`, `user_profiles.ts`).

  The bound `Table`'s `name` property has been renamed to `tableName`. This avoids a silent collision with the built-in `Function.prototype.name` that JavaScript carries on every function value (including the new unnamed-callable `UnnamedTable`).

  ### Lazy per-table schema construction

  `Table.make` takes a `() => Schema.Struct({...})` callback rather than a bare struct, and a bound `Table`'s `Fields`, `Doc`, and `tableDefinition` are lazy memoised getters that only invoke that callback on first access.

  Previously, every `confect/tables/<name>.ts` module ran `Schema.Struct({...})` (and the corresponding `compileTableSchema`/`defineTable` work) at module-load time. Because the codegen-emitted `_generated/schema.ts` is imported transitively from every per-group function bundle, loading any one function eagerly built _every_ table's schema graph—paying a cold-start cost proportional to the whole project, not just the function being invoked.

  The bound `Table` now exposes `Fields`/`Doc`/`tableDefinition` as lazy getters that compute their value on first access, then replace themselves with a plain non-writable data property so second-and-subsequent accesses are observably indistinguishable from a plain property (and skip all function-call overhead). The result: a function bundle only pays the schema-construction cost for tables it actually touches via `db.table(name)` (which reaches `Fields` through `Document.decode`). The `UnnamedTable` callable no longer exposes `Fields` or `tableDefinition`—read these off the bound `Table` (the generated `_generated/tables/<name>.ts` wrapper already binds the name).

  ### Migration
  1. Delete your `confect/schema.ts`. Codegen will refuse to run while a stray copy is present.
  2. Rename each `confect/tables/<Name>.ts` to a valid JS identifier in your chosen casing convention (e.g. `confect/tables/notes.ts`). The basename becomes the table name; you no longer pass it as an argument.
  3. Convert each table file to a **default-export-only** unnamed module: drop the name argument from `Table.make`, wrap the field-schema struct in a `() => ...` callback, and switch any `GenericId.GenericId("users")` references to `Id("users")` imported from `../_generated/id`:

     ```diff
     - import { GenericId } from "@confect/core";
       import { Table } from "@confect/server";
       import { Schema } from "effect";
     + import { Id } from "../_generated/id";

     - export default Table.make(
     -   "notes",
     -   Schema.Struct({
     -     userId: Schema.optional(GenericId.GenericId("users")),
     -     text: Schema.String,
     -   }),
     - );
     + export default Table.make(() =>
     +   Schema.Struct({
     +     userId: Schema.optional(Id("users")),
     +     text: Schema.String,
     +   }),
     + );
     ```

  4. Rewire every consumer site (specs, impls, integration tests, HTTP handlers, etc.) to import from the generated wrapper rather than directly from `tables/`. The wrapper is also where you now read `Doc`/`Fields`/`tableDefinition` (the unnamed `Table.make(...)` callable no longer exposes them):

     ```diff
     - import Notes from "../tables/Notes";
     + import notes from "../_generated/tables/notes";

     - returns: Schema.Array(Notes.Doc),
     + returns: Schema.Array(notes.Doc),
     ```

  5. Replace every remaining `GenericId.GenericId("x")` call site with `Id("x")` from `_generated/id` (in spec `args`/`returns`, in `TaggedError` schemas, in `TestConfect.run`, etc.).
  6. If you read `table.name` anywhere off a bound `Table`, rename it to `table.tableName`.
  7. Re-run `confect codegen`. It will create `confect/_generated/schema.ts`, `confect/_generated/convexSchema.ts`, `confect/_generated/id.ts`, and one `confect/_generated/tables/<name>.ts` wrapper per table; and it will rewrite `convex/schema.ts` to a one-line re-export.
  8. If you use `@confect/test`, pass the generated Convex schema definition to `TestConfect.layer`:

     ```diff
     - import confectSchema from "./confect/schema";
     + import confectSchema from "./confect/_generated/schema";
     + import convexSchema from "./confect/_generated/convexSchema";

       export const layer = TestConfect_.layer(
         confectSchema,
     +   convexSchema,
         import.meta.glob("./convex/**/!(*.*.*)*.*s"),
       );
     ```

  ### New warning: no tables discovered

  If a Confect project has no tables—either `confect/tables/` is missing entirely or it exists but contains no `.ts` files—codegen now emits a yellow `⚠` warning and continues, producing an empty `DatabaseSchema.make()`/`defineSchema({})`. Table-free backends (e.g. action-only proxies, webhook bridges) are still legal; the warning just catches the much more common case of a typoed directory name or files placed at the wrong path. To silence it, add at least one `Table.make(...)` module under `confect/tables/`.

  ### New error: invalid table filename

  Codegen now rejects table files whose basename is not a valid JS identifier (e.g. `user-profiles.ts`), starts with `_` (reserved for Convex system tables), or shadows a reserved JS keyword (e.g. `import.ts`). Rename the offending file to fix it—for example, `user-profiles.ts` → `user_profiles.ts` or `userProfiles.ts`.

### Patch Changes

- Updated dependencies [46045a9]
- Updated dependencies [762f7eb]
  - @confect/core@9.0.0-next.6
  - @confect/server@9.0.0-next.6

## 9.0.0-next.5

### Patch Changes

- 4cebebc: Switch the codegen bundler to [`bundle-require`](https://github.com/egoist/bundle-require).

  ### Why

  `9.0.0-next.4`'s `absoluteExternalsPlugin` externalized every bare-specifier import and rewrote it to a `file://` URL because the bundle was loaded via a parent-less `data:` URL. esbuild's resolver honors `tsconfig.json#compilerOptions.paths`, so a `~/src/foo`-style alias resolved to a local `.ts` file and got externalized as `file:///…/foo.ts`—which Node ESM cannot import (`ERR_UNKNOWN_FILE_EXTENSION`). The codegen bundler hand-rolled a third reimplementation of "load a TypeScript config file at runtime"; each iteration introduced a new bug.

  ### What changed
  - `@confect/cli/Bundler` now delegates to `bundle-require`, the library `tsup`, `unbuild`, `vite`, `vitest`, and `vuepress` use for this exact problem. `bundle-require` writes a temp `.mjs` next to the source, `import()`s it, and deletes it—so bare-specifier externals (third-party packages, workspace deps) resolve through Node's normal `node_modules` walk and tsconfig `paths` aliases stay inside the bundle.
  - `@confect/cli/confect/dev`'s watcher swaps `absoluteExternalsPlugin` for `bundle-require`'s `externalPlugin`, fed the project's `tsconfig.json#paths` via `loadTsConfig` so dev-mode rebuilds also bundle aliased local source instead of erroring on it.
  - The `absoluteExternalsPlugin` export is removed from `@confect/cli/Bundler`.

  ### Fixes
  - Restores `confect codegen` for any project that uses `tsconfig.json` `paths` aliases (e.g. `~/*`, `@/*`, `@app/*`) for its own source.
  - As a side benefit, `__dirname`, `__filename`, and `import.meta.url` inside bundled impls now resolve to the original source path instead of the temporary bundle URL (`bundle-require`'s built-in injection).
  - @confect/core@9.0.0-next.5
  - @confect/server@9.0.0-next.5

## 9.0.0-next.4

### Patch Changes

- 46e17f7: Externalize every bare-specifier dependency during codegen bundling instead of inlining third-party packages.

  ### Why

  Since `9.0.0-next.0`, codegen bundles each `*.impl.ts` with esbuild so it can load the default-exported `Layer` and read the snapshotted function names from a `Finalized` `GroupImpl`. The bundler only marked `@confect/core`, `@confect/server`, `effect`, and `@effect/*` as external—every other dependency, including all of `node_modules` and every `node:*` built-in reached through inlined CJS source, was bundled into the output. With `format: "esm"`, esbuild rewrites any CJS `require(...)` in that inlined source to a runtime shim that throws `Dynamic require of "<id>" is not supported`, so any impl importing a third-party package (`sharp`, `luxon`, `@clerk/backend`, `jsonwebtoken`, `openai`, etc.) failed during `validateImpl`.

  ### What changed
  - `@confect/cli/Bundler`'s `absoluteExternalsPlugin` now externalizes every bare specifier (anything not starting with `./`, `../`, or `/`), resolving each to an absolute file URL via the user's `node_modules`. `node:*` built-ins pass through unchanged.
  - The `EXTERNAL_PACKAGES` allow-list is removed; relative imports continue to be bundled so the user's own source is still transpiled together.
  - `@confect/cli/confect/dev` drops the redundant `external: EXTERNAL_PACKAGES` esbuild option—the plugin handles externalization for both codegen and dev-mode watchers.

  ### Fixes

  This restores `confect codegen` for impls that import any non-`@confect/*`/`effect`/`@effect/*` library, fixing the regression introduced in `9.0.0-next.0`.
  - @confect/core@9.0.0-next.4
  - @confect/server@9.0.0-next.4

## 9.0.0-next.3

### Patch Changes

- 6d85210: Resolve `FunctionImpl`/`GroupImpl` group paths via an immutable `paths` map on `Spec` instead of identity-walking the assembled tree.

  ### Why

  Since `9.0.0-next.1`, codegen has wrapped every parent leaf that has sibling subdirectory specs in `<parent>.addGroupAt("child", <child>)`. Because `GroupSpec.addGroupAt` is immutable, that produced a fresh object in the assembled tree, while the parent's `*.impl.ts` continued to hold a reference to the original imported leaf. The runtime resolver compared by `===`, so every such impl failed `validateImpl` with "Could not resolve group path for the provided GroupSpec." Child impls happened to work only because `GroupSpec.withName` was secretly mutating its argument in place to keep the child's identity stable—an asymmetry that was load-bearing for one half of the API and broken for the other.

  ### What changed
  - `@confect/core/Spec` carries a new `readonly paths: ReadonlyMap<GroupSpec.AnyWithProps, string>` field and exposes a chainable `Spec#addPath(group, path)` builder. `add`/`addAt`/`merge` propagate `paths` unchanged; `merge` re-prefixes a node spec's entries with `"node."` to match the merged tree.
  - `@confect/core/GroupSpec.withName` is now pure: it returns a fresh copy when the name differs and no longer rewrites the input in place. No new identity-tracking machinery is introduced.
  - `@confect/server/FunctionImpl.make` and `GroupImpl.make` resolve their group path via `api.spec.paths.get(group)`—an O(1) map lookup instead of a tree walk—and throw a clearer error pointing at `Spec.addPath` when the spec hasn't been registered.
  - `@confect/server/GroupPath` (the old identity-based resolver) is deleted.
  - `@confect/cli` codegen emits one `.addPath(<binding>, "<dot.path>")` call per leaf in `_generated/spec.ts` (and `_generated/nodeSpec.ts`) so the imported leaves carry their full paths into the assembled spec value.

  ### User-facing impact
  - Spec authoring (`*.spec.ts`) and impl authoring (`*.impl.ts`) APIs are unchanged. `FunctionImpl.make(api, spec, name, handler)` and `GroupImpl.make(api, spec)` keep their exact signatures.
  - Generated `_generated/spec.ts` (and `_generated/nodeSpec.ts`) pick up one `.addPath(...)` chain entry per leaf on the next `confect codegen` run. The shape is fully immutable—no module-load mutation, no hidden side effects.
  - Hand-rolled tests that construct a `Spec` and pass it to `Api.make` must now also call `.addPath(spec, "dot.path")` for any group they intend to look up.

  ### Fixes

  This eliminates the runtime regression introduced in `9.0.0-next.1` for any project layout where a `confect/{path}.spec.ts` declares functions alongside a sibling `confect/{path}/` subdirectory of further specs.

- Updated dependencies [6d85210]
  - @confect/core@9.0.0-next.3
  - @confect/server@9.0.0-next.3

## 9.0.0-next.2

### Patch Changes

- bf13919: Generate a unique import binding per spec leaf in `_generated/spec.ts`, even when sibling `*.spec.ts` files share a basename across directories.

  Previously, codegen keyed import bindings by file basename (the filename minus `.spec.ts`). When two leaves shared a basename they collapsed to a single binding, last write wins. Every `addGroupAt(...)` site that should have referenced any of the colliding leaves ended up referencing the same survivor, and every impl whose sibling spec was dropped failed `validateImpl` with `Could not resolve group path for the provided GroupSpec.` because the assembled tree no longer contained that spec object's identity.

  Each binding now carries its own `localName` derived from the leaf's full path segments (e.g. `scripts_operational_seed_mutations`), used both as the imported identifier and at the matching `addGroupAt` site. Top-level leaves with single-segment paths are unchanged (`env`, `notes`, etc.).
  - @confect/core@9.0.0-next.2
  - @confect/server@9.0.0-next.2

## 9.0.0-next.1

### Patch Changes

- 7cb20ab: Allow a `confect/{path}.spec.ts` file to declare functions even when a sibling `confect/{path}/` subdirectory contains further specs.

  Previously, every function on the parent spec silently disappeared from the generated api and refs in this layout: `refs.{path}.{fn}` was not defined, while `refs.{path}.{child}.{fn}` (from the subdirectory specs) worked. The parent's `*.impl.ts` continued to type-check on its own, so the missing functions only showed up when something tried to call them.

  Both `confect codegen` and `confect dev` now generate the parent's functions and the subdirectory's groups side by side, as `refs.{path}.{fn}` and `refs.{path}.{child}.{fn}`.

  Codegen also now reports a clear error when the parent spec declares a function or subgroup whose name matches one of the subdirectory's child segments, rather than letting the conflict turn into a runtime refs collision. `confect codegen` exits non-zero on this error; `confect dev` logs it and keeps watching so the next save can recover.
  - @confect/core@9.0.0-next.1
  - @confect/server@9.0.0-next.1

## 9.0.0-next.0

### Major Changes

- 6db3a3a: Derive Confect function paths from the filesystem layout of `confect/`. Each group lives in a colocated `*.spec.ts`/`*.impl.ts` pair, and the group's name is its path within `confect/` (file stem for top-level groups, dot-joined directory path for nested groups). See [Project Structure](https://confect.dev/concepts/project-structure), [File Naming Conventions](https://confect.dev/concepts/file-naming-conventions), and [The Spec/Impl Model](https://confect.dev/concepts/spec-impl-model) for the current model.

  Each `*.spec.ts` default-exports its `GroupSpec`. Each `*.impl.ts` default-imports its sibling spec, builds its `GroupImpl`, and default-exports the result of `GroupImpl.finalize`. Named co-exports on `*.spec.ts` (such as error classes) remain allowed.

  ### Why

  The previous model assembled every group's impl into a single root `confect/impl.ts` (plus `confect/nodeImpl.ts`), which `confect codegen` emitted as the aggregate `_generated/registeredFunctions.ts`. Every generated `convex/` module—one per Convex function—imported from that aggregate, so loading any single query, mutation, or action transitively loaded the impl module of every other Convex function in the project, along with all of their dependencies. For large projects this inflated each function's bundle and added meaningful cold-start cost on Convex.

  Splitting impl across colocated `*.impl.ts` files is the vehicle for fixing that. With this change, `confect codegen` emits one `_generated/registeredFunctions/{path}.ts` per group, and each generated `convex/` module imports only its own group's per-group registry—which in turn imports only its own sibling `.impl.ts`. A Convex function's cold-start bundle now scales with its own group's impl rather than with the size of the whole project.

  ### Breaking changes
  - `GroupSpec.make()` and `GroupSpec.makeNode()` no longer take a name argument; the group name is derived from the spec file's path within `confect/`.
  - `FunctionImpl.make(api, groupSpec, fn, handler)` and `GroupImpl.make(api, groupSpec)` now take the imported sibling spec object as their second argument instead of a dot-path string.
  - Every `GroupImpl` pipeline must end with `GroupImpl.finalize`, which only typechecks once every function declared by the spec has a corresponding `FunctionImpl` provided to the group layer. `GroupImpl.finalize` snapshots the names of every registered function onto the produced `Finalized` `GroupImpl` service value, and `confect codegen` reads those names to verify per-function coverage against the spec at runtime.
  - The previously-exported `Impl.make` and `Impl.finalize` (used by the old root `impl.ts`/`nodeImpl.ts` files) are removed. Per-group completeness is now enforced by `GroupImpl.finalize`.
  - Root `confect/spec.ts`, `confect/impl.ts`, `confect/nodeSpec.ts`, `confect/nodeImpl.ts`, and any parent aggregator `*.spec.ts`/`*.impl.ts` files are no longer used. `confect codegen` deletes any of these on upgrade, along with the stale `_generated/registeredFunctions.ts` and `_generated/nodeRegisteredFunctions.ts`.
  - Every module under `convex/` is re-emitted to import from `_generated/registeredFunctions/{path}` instead of the previous aggregate file. Users who commit `convex/` to source control should expect a full rewrite of that directory on first codegen.

  ### Migration
  1. For each existing group, create a colocated `confect/{path}.spec.ts` and `confect/{path}.impl.ts` pair (under a subdirectory for nested groups).
     - In each spec, call `GroupSpec.make()` (or `GroupSpec.makeNode()`) without a name and `export default` the result.
     - In each impl, default-import the sibling spec (e.g. `import notes from "./notes.spec"`), pass it to `FunctionImpl.make`/`GroupImpl.make` in place of the previous dot-path string, append `GroupImpl.finalize` to the pipeline, and `export default` the resulting `GroupImpl` layer:
       ```ts
       export default GroupImpl.make(api, notes).pipe(
         Layer.provide(list),
         Layer.provide(insert),
         GroupImpl.finalize,
       );
       ```
  2. Delete root `confect/spec.ts`, `confect/impl.ts`, `confect/nodeSpec.ts`, `confect/nodeImpl.ts`, and any parent aggregator spec/impl files. (`confect codegen` will also delete any of these it finds, plus the stale `_generated/registeredFunctions.ts` and `_generated/nodeRegisteredFunctions.ts`, so this step can be skipped.)
  3. Run `confect codegen`. Every module under `convex/` will be re-emitted.

### Patch Changes

- Updated dependencies [6db3a3a]
  - @confect/core@9.0.0-next.0
  - @confect/server@9.0.0-next.0

## 8.0.0

### Minor Changes

- 4bb2722: Bump Effect ecosystem to latest. `@effect/platform` is now `^0.96.1` and `@effect/platform-node` is now `^0.106.0` in `@confect/server`'s peer dependencies; `effect` peer is now `^3.21.2` across packages. Consumers must upgrade `@effect/platform`, `@effect/platform-node`, and `effect` in lockstep when bumping `@confect/server`.
- 40c1cff: Switch sibling `@confect/*` peer-dependency specifiers from `workspace:*` to `workspace:^`. Published peer ranges are now caret-based (e.g. `^7.0.0`) instead of exact-pinned, so non-major upgrades of one `@confect/*` package no longer fall out of range for its peer dependents.

  Paired with the Changesets `onlyUpdatePeerDependentsWhenOutOfRange` flag, this prevents the entire `@confect/*` family from being promoted to a major bump on every release when only minor/patch changes are present.

  `@confect/cli` additionally moves `@effect/platform` from `peerDependencies` to `dependencies`, since the CLI consumes it as an internal implementation detail (for `FileSystem`/`Path`) rather than exposing it in its public API. Consumers no longer need to install `@effect/platform` themselves to use the CLI.

### Patch Changes

- f308edd: Fix `confect codegen` and `confect dev` failing with "Cannot find package '@confect/core'"/"'@confect/server'" when the user's spec or impl files are bundled. The internal esbuild plugin used `import.meta.resolve(specifier, parent)` to resolve external imports, but Node silently ignores the second argument, so resolution always walked up from the CLI's own bundled file instead of from the user's project. Switched to `createRequire` keyed on the importing file's directory so external packages resolve out of the user's `node_modules`.
- Updated dependencies [4bb2722]
- Updated dependencies [40c1cff]
  - @confect/core@8.0.0

## 7.0.0

### Patch Changes

- Updated dependencies [90094d0]
  - @confect/core@7.0.0
  - @confect/server@7.0.0

## 6.0.0

### Patch Changes

- Updated dependencies [df95ce7]
- Updated dependencies [a8083e8]
- Updated dependencies [228589b]
  - @confect/core@6.0.0
  - @confect/server@6.0.0

## 5.0.0

### Patch Changes

- Updated dependencies [8853cbf]
  - @confect/server@5.0.0
  - @confect/core@5.0.0

## 4.0.0

### Major Changes

- 60be7e6: Add Effect-native cron job support via new `CronJob` and `CronJobs` modules.

  Cron jobs are now defined using Effect's `Cron` (cron expressions) or `Duration` (fixed intervals) types instead of the vanilla Convex `cronJobs()` API. `CronJob.make` creates individual jobs with a unique identifier, schedule, and ref to an internal mutation or action. `CronJobs.make()` creates an empty collection with a chainable `.add()` method.

  Interval schedules are represented in the largest whole unit possible (hours > minutes > seconds) to avoid floating-point precision issues with large durations.

- 8ae4d51: Standardize all Effect service tags to a consistent `@confect/{package}/{ServiceName}` format.

  The `Storage` namespace export has been removed from `@confect/server`. `StorageReader`, `StorageWriter`, `StorageActionWriter`, and `BlobNotFoundError` are now exported as individual top-level namespaces. Replace `Storage.StorageReader` with `StorageReader.StorageReader`, etc. After upgrading, rerun `confect codegen` to regenerate the `services.ts` file.

### Patch Changes

- Updated dependencies [60be7e6]
- Updated dependencies [641fd99]
- Updated dependencies [8ae4d51]
  - @confect/server@4.0.0
  - @confect/core@4.0.0

## 3.0.0

### Minor Changes

- 5fb6a61: Add support for plain Convex functions. Plain Convex queries, mutations, and actions can now be included in your Confect spec and impl tree using new `FunctionSpec.convexPublic*` and `FunctionSpec.convexInternal*` constructors. This enables interop with Convex components and libraries (such as Workpool, Workflow, Migrations, and Better Auth) that require user-defined or -provided Convex functions.

### Patch Changes

- Updated dependencies [5fb6a61]
  - @confect/core@3.0.0
  - @confect/server@3.0.0

## 2.0.0

### Patch Changes

- Updated dependencies [69ce9c9]
- Updated dependencies [f78c58a]
  - @confect/server@2.0.0
  - @confect/core@2.0.0

## 1.0.3

### Patch Changes

- 12b465a: Confect no longer maintains an `app.ts` which maps to `convex.config.ts`. If you'd like to use Convex components, define a `convex.config.ts` file in your `convex/` folder directly.
  - @confect/server@1.0.3
  - @confect/core@1.0.3

## 1.0.2

### Patch Changes

- Updated dependencies [c4f9d67]
  - @confect/server@1.0.2
  - @confect/core@1.0.2

## 1.0.1

### Patch Changes

- d3ecdc7: Fix codegen failure in projects without `"type": "module"` in their `package.json`. Also dramatically improve codegen performance.
- Updated dependencies [00b12a0]
  - @confect/core@1.0.1
  - @confect/server@1.0.1

## 1.0.0

### Major Changes

- 2ff70a7: Initial release.

## 1.0.0-next.4

### Patch Changes

- 46109fb: Support Node actions
- Updated dependencies [46109fb]
  - @confect/server@1.0.0-next.4
  - @confect/core@1.0.0-next.4

## 1.0.0-next.3

### Patch Changes

- 9cd3cda: `confect/_generated/refs.ts` now default exports the `Refs` object, which now contains `public` and `internal` fields for each corresponding collection of Confect functions
- 186c130: `FunctionSpec.query` becomes `FunctionSpec.publicQuery`, same for mutations and actions
- Updated dependencies [9cd3cda]
- Updated dependencies [186c130]
  - @confect/server@1.0.0-next.3
  - @confect/core@1.0.0-next.3

## 1.0.0-next.2

### Patch Changes

- 071b6ed: Upgrade deps
- Updated dependencies [071b6ed]
- Updated dependencies [afc9fb4]
  - @confect/server@1.0.0-next.2
  - @confect/core@1.0.0-next.2

## 1.0.0-next.1

### Patch Changes

- Updated dependencies [5a4127f]
  - @confect/core@1.0.0-next.1
  - @confect/server@1.0.0-next.1

## 1.0.0-next.0

### Major Changes

- 2ff70a7: Initial release.

### Patch Changes

- Updated dependencies [2ff70a7]
  - @confect/server@1.0.0-next.0
