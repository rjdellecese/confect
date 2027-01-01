export const consumerFiles = (profile: "react" | "ui") => ({
  "tsconfig.json": `${Result.getOrThrow(
    Schema.encodeResult(Schema.fromJsonString(Schema.Unknown, { space: 2 }))({
      compilerOptions: {
        target: "ESNext",
        module: "ESNext",
        moduleResolution: "Bundler",
        lib: ["ESNext", "DOM"],
        strict: true,
        exactOptionalPropertyTypes: true,
        noUncheckedIndexedAccess: true,
        skipLibCheck: false,
        ...(profile === "ui"
          ? { declaration: true, emitDeclarationOnly: true, outDir: "types" }
          : { noEmit: true }),
        types: profile === "react" ? ["node", "react"] : ["node"],
        jsx: profile === "react" ? "react-jsx" : undefined,
      },
      include: ["**/*.ts", "**/*.tsx"],
      exclude: ["node_modules"],
    }),
  )}\n`,
  "convex.json": '{ "functions": "convex/" }\n',
  "convex/convex.config.ts": `import { defineApp } from "convex/server";
export default defineApp();
`,
  "confect/probes.ts": `export const schemaBuilds = { table: 0, args: 0, returns: 0 };
`,
  "confect/tasks.spec.ts": `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";

export default GroupSpec.make().addFunction(FunctionSpec.internalMutation({
  name: "count",
  args: () => ({ count: Schema.FiniteFromString }),
  returns: () => Schema.Void,
}));
`,
  "confect/tasks.impl.ts": `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import tasksSpec from "./tasks.spec";

export default GroupImpl.make(tasksSpec).pipe(
  Layer.provide(FunctionImpl.make(tasksSpec, "count", () => Effect.void)),
  GroupImpl.finalize,
);
`,
  "confect/crons.ts": `import { CronJob, CronJobs, CronWindow } from "@confect/server";
import * as Window from "@confect/server/CronWindow";
import refs from "./_generated/refs";

const args = { count: 42 };
export default CronJobs.make()
  .add(CronJob.make("hourly", Window.hourly(), refs.internal.tasks.count, args))
  .add(CronJob.make("daily", CronWindow.daily({ hourUtc: 17 }), refs.internal.tasks.count, args))
  .add(CronJob.make("weekly", CronWindow.weekly({ dayOfWeek: "monday", hourUtc: 9 }), refs.internal.tasks.count, args))
  .add(CronJob.make("monthly", CronWindow.monthly({ day: 1, hourUtc: 0 }), refs.internal.tasks.count, args));
`,
  "confect/tables/notes.ts": `import { Table } from "@confect/core";
import * as Schema from "effect/Schema";
import { Id } from "../_generated/id";
import { schemaBuilds } from "../probes";

export default Table.make(() => {
  schemaBuilds.table += 1;
  return Schema.Struct({
    text: Schema.String,
    parent: Schema.optionalKey(Id("notes")),
  });
});
`,
  "confect/tables/vectors.ts": `import { Table } from "@confect/core";
import * as Schema from "effect/Schema";

export default Table.make(() => Schema.Struct({
  embedding: Schema.Array(Schema.Finite),
  category: Schema.String,
})).vectorIndex("embedding", {
  vectorField: "embedding",
  filterFields: ["category"],
  dimensions: 3,
});
`,
  "confect/http.ts": `import * as HttpRouter_ from "@confect/server/HttpRouter";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type databaseSchema from "./_generated/schema";
import type { Id } from "./_generated/id";
import { VectorSearch } from "./_generated/services";

export const health = HttpRouter_.make<typeof databaseSchema>(
  HttpRouter.add("GET", "/health", HttpServerResponse.text("ok")),
);

const routes: HttpRouter_.Routes<typeof databaseSchema> = HttpRouter.add(
  "GET", "/search", Effect.gen(function* () {
    const search = yield* VectorSearch;
    const matches: Array<{ _id: Id<"vectors">; _score: number }> = yield* search("vectors", "embedding", {
      vector: [1, 0, 0],
      filter: (q) => q.eq("category", "public"),
    });
    return yield* HttpServerResponse.json(matches);
  }),
);

export default HttpRouter_.make<typeof databaseSchema>(routes);
`,
  "confect/notes.spec.ts": `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
import { schemaBuilds } from "./probes";

export default GroupSpec.make().addFunction(FunctionSpec.publicQuery({
  name: "count",
  args: () => {
    schemaBuilds.args += 1;
    return { count: Schema.FiniteFromString };
  },
  returns: () => {
    schemaBuilds.returns += 1;
    return Schema.FiniteFromString;
  },
}));
`,
  "confect/notes.impl.ts": `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import { Auth } from "./_generated/services";
import notesSpec from "./notes.spec";

export const count = Effect.fn("notes.count")(function* (args: { readonly count: number }) {
  const auth = yield* Auth;
  const identity = yield* auth.userIdentity.pipe(Effect.orDie);
  return args.count + identity.subject.length;
});

const countImpl = FunctionImpl.make(notesSpec, "count", count);
export default GroupImpl.make(notesSpec).pipe(
  Layer.provide(countImpl),
  GroupImpl.finalize,
);
`,
  "consumer.ts": `import type { Ref } from "@confect/core";
import type { Handler } from "@confect/server";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import refs from "./confect/_generated/refs";
import type { NotesDoc } from "./confect/_generated/docs";
import notesTable from "./confect/_generated/tables/notes";
import { Id } from "./confect/_generated/id";
import type databaseSchema from "./confect/_generated/schema";
import { DatabaseReader, MutationAuth, Storage, TransactionMetadata } from "./confect/_generated/services";

export const args: Ref.Args<typeof refs.public.notes.count> = { count: 41 };
export const result: Ref.Returns<typeof refs.public.notes.count> = 42;
export const noteId: Id<"notes"> = Schema.decodeUnknownSync(Id("notes"))("consumer-note");
export const readNotes: () => Effect.Effect<ReadonlyArray<NotesDoc>, never, DatabaseReader> =
  Effect.fn("consumer.readNotes")(function* () {
    const reader = yield* DatabaseReader;
    return yield* reader.table(notesTable).index("by_creation_time").collect().pipe(Effect.orDie);
  });

export const copyBlob: (id: Id<"_storage">) => Effect.Effect<Id<"_storage">, never, Handler.MutationServices<typeof databaseSchema>> =
  Effect.fn("consumer.copyBlob")(function* (id) {
    const storage = yield* Storage;
    const blob = yield* storage.get(id).pipe(Effect.orDie);
    return yield* storage.store(blob);
  });

export const snapshotTimestamp: Effect.Effect<bigint, never, Handler.QueryServices<typeof databaseSchema>> =
  Effect.flatMap(TransactionMetadata, (transaction) => transaction.snapshotTimestamp);

export const signedToken: Effect.Effect<string, never, Handler.MutationServices<typeof databaseSchema>> =
  Effect.flatMap(MutationAuth, (auth) => auth.signJwt({ claims: { aud: "consumer" }, expiresInSeconds: 60 }));

// @ts-expect-error The consumer passes decoded numbers, not encoded strings.
export const encodedArgsAreNotDecodedArgs: Ref.Args<typeof refs.public.notes.count> = { count: "41" };
`,
  "compilerConsumer.ts": `import { ConfectApp, ConvexApp, ConvexModules, Project } from "@confect/compiler";
import * as Match from "effect/Match";

export const discoverProject = Project.discover(".");
export const discoverProjects = (directories: ReadonlyArray<string>) => directories.map(Project.discover);
export const groupFiles = (project: Project.Project) => project.groups;
export const loadConfectApp = (project: Project.Project) => ConfectApp.fromProject(project);
export const editorSources = (confectApp: ConfectApp.ConfectApp) => confectApp.helperModules;
export const groupContracts = (confectApp: ConfectApp.ConfectApp) => confectApp.groups;
export const nodeGroups = (confectApp: ConfectApp.ConfectApp) =>
  confectApp.groups.filter((group) => group.runtime === "Node");
export const tableFiles = (confectApp: ConfectApp.ConfectApp) => confectApp.tables;
export const componentMounts = (confectApp: ConfectApp.ConfectApp) => confectApp.componentMounts;
export const componentBoundaries = (confectApp: ConfectApp.ConfectApp) => confectApp.componentBoundaries;
export const importFailure = (error: ConfectApp.LoadError) =>
  ConfectApp.ImportError.is(error) ? error : undefined;
export const workerFailure = (error: unknown) =>
  ConfectApp.WorkerError.is(error) ? error : undefined;
export const planConvexApp = (confectApp: ConfectApp.ConfectApp) => ConvexApp.fromConfectApp(confectApp);
export const schemaDefinition = (module: ConvexApp.ConvexModule) =>
  schemaModule(module)?.definition;
export const schemaModule = (module: ConvexApp.ConvexModule) =>
  Match.value(module).pipe(
    Match.discriminator("role")("schema", (schema) => schema),
    Match.orElse(() => undefined),
  );
export const plannedFunctions = (convexApp: ConvexApp.ConvexApp) =>
  convexApp.modules.filter((module) => module.role === "functions");
export const nativeFunctions = (module: ConvexApp.ConvexModule) =>
  module.role === "registration" && module.runtime === "Convex"
    ? module.functionDeclarations.filter((declaration) => declaration.registration === "native")
    : [];
export const renderConvexModules = (convexApp: ConvexApp.ConvexApp) => ConvexModules.fromConvexApp(convexApp);
export const renderedSchema = (module: ConvexModules.RenderedModule) =>
  Match.value(module).pipe(
    Match.discriminator("role")("schema", (schema) => schema),
    Match.orElse(() => undefined),
  );
export const renderedFunctions = (renderedConvexModules: ConvexModules.ConvexModules) =>
  renderedConvexModules.modules.filter((module) => module.role === "functions");
export const writeModules = (renderedConvexModules: ConvexModules.ConvexModules) => ConvexModules.write(renderedConvexModules);
export const watchModules = ConvexModules.watch(".");
export const watchFailure = (watchEvent: ConvexModules.WatchEvent) =>
  Match.valueTags(watchEvent, {
    Failed: ({ error }) => error,
    Ready: () => undefined,
  });
export const watchChanges = (watchEvent: ConvexModules.WatchEvent) =>
  Match.valueTags(watchEvent, {
    Ready: ({ writeResult }) => writeResult,
    Failed: () => undefined,
  });
export const unmanagedModules = (successfulWrite: ConvexModules.WriteResult) => successfulWrite.unmanagedModules;
export const moduleConflictError = (writeError: ConvexModules.WriteError) =>
  ConvexModules.ModuleConflictError.is(writeError) ? writeError : undefined;
export const modifiedOutputError = (writeError: ConvexModules.WriteError) =>
  ConvexModules.ModifiedOutputError.is(writeError) ? writeError : undefined;
export const unsafeOutputPathError = (writeError: ConvexModules.WriteError) =>
  ConvexModules.UnsafeOutputPathError.is(writeError) ? writeError : undefined;
export const invalidManifestError = (writeError: ConvexModules.WriteError) =>
  ConvexModules.InvalidManifestError.is(writeError) ? writeError : undefined;
`,
  "compilerSmoke.ts": `import * as NodeAssert from "node:assert/strict";
import * as NodePath from "node:path";
import * as Compiler from "@confect/compiler";
import * as ConfectApp from "@confect/compiler/ConfectApp";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Result from "effect/Result";
import * as CompilerConsumer from "./compilerConsumer";

NodeAssert.deepEqual(Object.keys(Compiler).sort(), ["ConfectApp", "ConvexApp", "ConvexModules", "Project", "Source"]);
for (const name of ["Helpers", "Evaluation", "internal/Bootstrap", "internal/Evaluation", "internal/Inspection"]) {
  await NodeAssert.rejects(import("@confect/compiler/" + name));
}
for (const name of ["inspect", "validate", "run", "fromWorkerMessage", "Response", "InvalidRequestError"]) {
  NodeAssert.ok(!(name in ConfectApp));
}
const workerError = ConfectApp.WorkerError.make({ cause: "stopped", dependencyPaths: [Compiler.Source.FileSystemPath.make(process.cwd())] });
NodeAssert.equal(CompilerConsumer.workerFailure(workerError)?.cause, "stopped");
NodeAssert.equal(CompilerConsumer.importFailure(workerError), undefined);
const project = await Effect.runPromise(CompilerConsumer.discoverProject.pipe(Effect.provide(NodeServices.layer)));
const confectApp = await Effect.runPromise(CompilerConsumer.loadConfectApp(project).pipe(Effect.provide(NodeServices.layer)));
const helpers: ReadonlyArray<ConfectApp.HelperModule> = CompilerConsumer.editorSources(confectApp);
NodeAssert.ok(helpers.some(({ logicalModulePath, sourceText }) => logicalModulePath === "confect/_generated/refs.ts" && sourceText.length > 0));
NodeAssert.deepEqual(CompilerConsumer.groupContracts(confectApp).map(({ groupSpec }) => groupSpec.logicalModulePath), ["confect/notes.spec.ts", "confect/tasks.spec.ts"]);
NodeAssert.deepEqual(confectApp.tables.map(({ tableSource }) => tableSource.logicalModulePath), ["confect/tables/notes.ts", "confect/tables/vectors.ts"]);
NodeAssert.ok(confectApp.dependencyPaths.includes(Compiler.Source.FileSystemPath.make(NodePath.join(project.confectDirectory, "probes.ts"))));
const convexApp = Result.getOrThrow(CompilerConsumer.planConvexApp(confectApp));
NodeAssert.ok(convexApp.modules.some((module) => module.role === "functions" && module.groupName === "notes"));
const renderedConvexModules = CompilerConsumer.renderConvexModules(convexApp);
NodeAssert.ok(renderedConvexModules.modules.some(({ logicalModulePath }) => logicalModulePath === "convex/notes.ts"));
NodeAssert.deepEqual(renderedConvexModules.helperModules, helpers);
const host = Match.value<string | undefined>(process.versions.bun).pipe(
  Match.when(undefined, () => "Node.js"),
  Match.when(Match.defined, () => "Bun"),
  Match.exhaustive,
);
console.log("Installed compiler smoke passed on", host);
${
  profile === "ui"
    ? `
const bundlePackage = await import("@confect/bundle");
const ProjectBundle = await import("@confect/bundle/ProjectBundle");
NodeAssert.equal(ProjectBundle.fromProject, bundlePackage.ProjectBundle.fromProject);
for (const exports of [bundlePackage.ProjectBundle, ProjectBundle]) {
  NodeAssert.deepEqual(Object.keys(exports).filter((name) => name.startsWith("from")), ["fromProject"]);
}
for (const name of ["Bundle", "ModuleBundle", "internal/ModuleBundle"]) {
  NodeAssert.ok(!(name in bundlePackage));
  await NodeAssert.rejects(import("@confect/bundle/" + name));
}
const BundleConsumer = await import("./bundleConsumer");
const projectBundle = await Effect.runPromise(BundleConsumer.buildProjectBundle(project).pipe(Effect.provide(NodeServices.layer)));
const bundledModules = BundleConsumer.rootModules(projectBundle);
NodeAssert.equal(projectBundle.root.definition.path, "convex.config.js");
NodeAssert.deepEqual(projectBundle.components, []);
for (const modulePath of ["schema.js", "notes.js"]) {
  const bundledModule = bundledModules.find(({ path }) => path === modulePath);
  NodeAssert.ok(bundledModule, modulePath);
  NodeAssert.equal(bundledModule.runtime, "Convex");
  NodeAssert.ok(bundledModule.source.length > 0);
  NodeAssert.ok(bundledModule.sourceMap.length > 0);
}
const { Artifact } = bundlePackage;
const artifact = await Effect.runPromise(Artifact.fromProjectBundle(projectBundle));
const artifactBytes = await Effect.runPromise(Artifact.encode(artifact));
NodeAssert.ok(artifactBytes instanceof Uint8Array);
const restored = await Effect.runPromise(Artifact.decode(artifactBytes));
NodeAssert.equal(restored.digest, artifact.digest);
NodeAssert.deepEqual(restored.contents, artifact.contents);
console.log("Installed bundle smoke passed on", host);
const { Deployment } = await import("@confect/deploy");
const DeployModule = await import("@confect/deploy/Deployment");
NodeAssert.equal(Deployment.push, DeployModule.push);
await NodeAssert.rejects(import("@confect/deploy/" + "internal/Push"));
const DeployConsumer = await import("./deployConsumer");
const invalid = await Effect.runPromise(Effect.flip(DeployConsumer.pushSaved(Uint8Array.of(0xff))));
NodeAssert.equal(invalid._tag, "InvalidArtifactError");
console.log("Installed deployment smoke passed on", host);
`
    : ""
}
`,
  "smoke.ts": `import assert from "node:assert/strict";
import "./compilerSmoke";
import { Ref } from "@confect/core";
import { CronWindow, FunctionRegistryItem, Registry, type RegistryItems } from "@confect/server";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MutableRef from "effect/Ref";
import refs from "./confect/_generated/refs";
import { GroupImpl } from "./confect/_generated/server";
import { Auth } from "./confect/_generated/services";
import notesTable from "./confect/_generated/tables/notes";
import notesImpl, { count } from "./confect/notes.impl";
import { schemaBuilds } from "./confect/probes";

assert.deepEqual(schemaBuilds, { table: 0, args: 0, returns: 0 });

let acquired = 0;
let released = 0;
const authLayer = Layer.effect(Auth, Effect.acquireRelease(
  Effect.sync(() => {
    acquired += 1;
    return Auth.of({ userIdentity: Effect.succeed({
      subject: "x", issuer: "consumer", tokenIdentifier: "consumer|x",
    }) });
  }),
  () => Effect.sync(() => { released += 1; }),
));

await Effect.runPromise(Effect.gen(function* () {
  const registry = yield* MutableRef.make<RegistryItems.RegistryItems>({});
  const context = yield* Layer.build(notesImpl).pipe(Effect.provideService(Registry.Registry, registry));
  const group = Context.get(context, GroupImpl.GroupImpl({ finalizationStatus: "Finalized" }));
  assert.deepEqual(group.registeredFunctionNames, ["count"]);
  const items = yield* MutableRef.get(registry);
  assert(FunctionRegistryItem.isFunctionRegistryItem(items.count));
  assert.equal(items.count.handler, count);
  assert.deepEqual(schemaBuilds, { table: 0, args: 0, returns: 0 });
  assert.equal(yield* count({ count: 41 }).pipe(Effect.provide(authLayer)), 42);
}).pipe(Effect.scoped));
assert.equal(acquired, 1);
assert.equal(released, 1);

assert.equal(Ref.hasErrorSchema(refs.public.notes.count), false);
assert.deepEqual(Ref.encodeArgsSync(refs.public.notes.count, { count: 41 }), { count: "41" });
assert.deepEqual(Ref.decodeArgsSync(refs.public.notes.count, { count: "41" }), { count: 41 });
assert.equal(Ref.decodeReturnsSync(refs.public.notes.count, "42"), 42);
assert.deepEqual(schemaBuilds, { table: 0, args: 1, returns: 1 });
assert.throws(() => Ref.decodeReturnsSync(refs.public.notes.count, "not-a-number"));
assert.equal(notesTable.Doc, notesTable.Doc);
assert.equal(schemaBuilds.table, 1);
assert.equal(await Effect.runPromise(Ref.runWithCodec(refs.public.notes.count, { count: 41 }, (_ref, args) => {
  assert.deepEqual(args, { count: "41" });
  return Promise.resolve("42");
})), 42);
${
  profile === "ui"
    ? `
const WebSocketClient = await import("@confect/js/WebSocketClient");
const Stream = await import("effect/Stream");
const UiQuery = await import("effect/ui/Query");
const { CountNotes } = await import("./client");
const counted = await Effect.runPromise(CountNotes.get({ count: 41 }).pipe(
  Effect.provide(Layer.mergeAll(
    UiQuery.layer(),
    CountNotes.layer.pipe(Layer.provide(Layer.mock(WebSocketClient.WebSocketClient, {
      url: "https://consumer.invalid",
      reactiveQuery: (ref, ...args) => {
        assert.deepEqual(args, [{ count: 41 }]);
        return Stream.fromEffect(Effect.orDie(Ref.decodeReturns(ref, "42")));
      },
    }))),
  )),
));
assert.equal(counted, 42);
`
    : ""
}
const { default: generatedCrons } = await import("./convex/crons");
const { default: confectCrons } = await import("./confect/crons");
assert.equal(generatedCrons, confectCrons.convexCronJobs);
for (const [identifier, schedule] of Object.entries({
  hourly: { type: "hourly" },
  daily: { type: "daily", hourUTC: 17 },
  weekly: { type: "weekly", dayOfWeek: "monday", hourUTC: 9 },
  monthly: { type: "monthly", day: 1, hourUTC: 0 },
})) {
  const job = generatedCrons.crons[identifier]!;
  assert.deepEqual(job, { name: "tasks:count", args: [{ count: "42" }], schedule });
  assert.equal(Object.hasOwn(job.schedule, "minuteUTC"), false);
  assert.equal(Object.hasOwn(job.schedule, "_tag"), false);
  const window = confectCrons.cronJobs[identifier]!.schedule;
  assert(CronWindow.isCronWindow(window));
  assert.equal(window._tag.toLowerCase(), identifier);
  assert.equal(Object.hasOwn(window, "type"), false);
}
console.log("Installed consumer smoke passed");
`,
  ...(profile === "react"
    ? {
        "client.tsx": `import { useQuery } from "@confect/react";
import type * as QueryResult from "@confect/react/QueryResult";
import refs from "./confect/_generated/refs";

export function useCount(count: number): QueryResult.QueryResult<number> {
  return useQuery(refs.public.notes.count, { count });
}

export function Count() {
  const result = useCount(41);
  return <output>{result._tag === "Success" ? result.value.toFixed() : "Loading"}</output>;
}
`,
      }
    : {
        "bundleConsumer.ts": `import { ProjectBundle } from "@confect/bundle";
import type * as ProjectBundleModule from "@confect/bundle/ProjectBundle";
import type { Project } from "@confect/compiler";
import type * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

type OnlyProjectBuilder<Builder extends "fromProject"> = Builder;
type BarrelBuilders = OnlyProjectBuilder<Extract<keyof typeof ProjectBundle, \`from\${string}\`>>;
type SubpathBuilders = OnlyProjectBuilder<Extract<keyof typeof ProjectBundleModule, \`from\${string}\`>>;

export const buildProjectBundle = (project: Project.Project) =>
  ProjectBundle.fromProject(project) satisfies Effect.Effect<ProjectBundle.ProjectBundle, ProjectBundle.BuildError, FileSystem.FileSystem | Path.Path>;
export const rootModules = (projectBundle: ProjectBundle.ProjectBundle) => projectBundle.root.modules;
`,
        "deployConsumer.ts": `import { Artifact } from "@confect/bundle";
import { Deployment } from "@confect/deploy";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

export const push = (artifact: Artifact.Artifact) => Deployment.push(artifact).pipe(
  Effect.provideService(Deployment.Target, {
    url: "http://127.0.0.1:1",
    adminKey: Redacted.make("synthetic"),
  }),
);
export const pushSaved = (artifactBytes: Uint8Array) => Artifact.decode(artifactBytes).pipe(Effect.flatMap(push));
export const evaluate = (artifact: Artifact.Artifact) => Deployment.evaluate(artifact);
export const buildAndPush = (directory: string) => Deployment.buildAndPush(directory);
`,
        "queries.ts": `import { FunctionSpec, Ref } from "@confect/core";
import { PaginatedQuery, Query } from "@confect/ui";
import * as Schema from "effect/Schema";
import refs from "./confect/_generated/refs";

export class CountNotes extends Query.Service<CountNotes>()(
  "notes/count",
  refs.public.notes.count,
) {}

export class NotesPage extends PaginatedQuery.Service<NotesPage>()(
  "notes/page",
  Ref.make("notes", FunctionSpec.publicPaginatedQuery({
    name: "page",
    args: () => ({}),
    item: () => Schema.String,
  })),
  { numItems: 10 },
) {}
`,
        "client.ts": `import { Command, Query } from "@confect/ui";
import type * as WebSocketClient from "@confect/js/WebSocketClient";
import type * as Layer from "effect/Layer";
import refs from "./confect/_generated/refs";
import { CountNotes } from "./queries";

export { CountNotes };
export const layer: Layer.Layer<CountNotes, never, WebSocketClient.WebSocketClient> = CountNotes.layer;
export type CountError = Query.Error<typeof refs.public.notes.count>;
export const mutation = Command.Mutation;
`,
      }),
});
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
