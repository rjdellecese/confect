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
  "author/package.json": `{
  "name": "@fixture/counter",
  "version": "1.0.0",
  "type": "module",
  "files": ["dist"],
  "exports": {
    "./convex.config.js": "./dist/convex/convex.config.js",
    "./_generated/component.js": "./dist/component.js",
    "./contract": "./dist/confect/_generated/contract.js"
  },
  "peerDependencies": {
    "@confect/core": "*",
    "@confect/server": "*",
    "convex": "^1.48.0",
    "effect": "~4.2.0"
  }
}
`,
  "author/tsconfig.json": `{
  "extends": "../tsconfig.json",
  "compilerOptions": {
    "noEmit": false, "emitDeclarationOnly": false, "declaration": true,
    "rootDir": ".", "outDir": "dist"
  },
  "include": ["confect", "convex", "component.ts"]
}
`,
  "author/convex/convex.config.ts": `import { defineComponent } from "convex/server";
export default defineComponent("counter");
`,
  "author/confect/counter.spec.ts": `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";

export default GroupSpec.make().addFunction(FunctionSpec.publicQuery({
  name: "next",
  args: () => ({ count: Schema.FiniteFromString }),
  returns: () => Schema.FiniteFromString,
}));
`,
  "author/confect/counter.impl.ts": `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server.js";
import spec from "./counter.spec.js";

export default GroupImpl.make(spec).pipe(
  Layer.provide(FunctionImpl.make(spec, "next", ({ count }) => Effect.succeed(count + 1))),
  GroupImpl.finalize,
);
`,
  "author/component.ts": `import type { ApiFromModules, FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";

type Next = ApiFromModules<{ counter: typeof import("./convex/counter.js") }>["counter"]["next"];
export type ComponentApi<Name extends string> = {
  counter: { next: FunctionReference<"query", "internal", FunctionArgs<Next>, FunctionReturnType<Next>, Name> };
};
`,
  "convex/convex.config.ts": `import { defineApp } from "convex/server";
import counter from "@fixture/counter/convex.config.js";

const app = defineApp();
app.use(counter, { name: "left" });
export default app;
`,
  "component.ts": `import assert from "node:assert/strict";
import * as Component from "@confect/core/Component";
import * as Ref from "@confect/core/Ref";
import contract from "@fixture/counter/contract";
import { getFunctionAddress, type FunctionReference } from "convex/server";
import * as Effect from "effect/Effect";
import { components } from "./confect/_generated/components";

const reference = components.left.counter.next;
const native = Component.native(reference);
const bound = Component.bind(components.left, contract).counter.next;
const call = (ref: FunctionReference<"query", "internal">, args: unknown) => {
  assert.deepEqual(getFunctionAddress(ref), getFunctionAddress(reference));
  assert.deepEqual(args, { count: "41" });
  return Promise.resolve("42");
};
const encoded: string = await Effect.runPromise(Ref.runWithCodec(native, { count: "41" }, call));
const decoded: number = await Effect.runPromise(Ref.runWithCodec(bound, { count: 41 }, call));
assert.equal(encoded, "42");
assert.equal(decoded, 42);

// @ts-expect-error The native reference accepts only wire values.
const decodedArgs: Ref.Args<typeof native> = { count: 41 };
// @ts-expect-error The bound reference accepts only decoded values.
const encodedArgs: Ref.Args<typeof bound> = { count: "41" };
// @ts-expect-error Component functions are backend-only.
const frontend: Ref.AnyPublicQuery = bound;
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
  "smoke.ts": `import "./component";
import assert from "node:assert/strict";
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
