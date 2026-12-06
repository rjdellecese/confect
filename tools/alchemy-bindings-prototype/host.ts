// Stands in for a deployed Alchemy host (a Worker or Lambda): it gives the
// bindings the runtime context a host would, with the deployment's URL in the
// variable Alchemy would have set at deploy.
import * as Convex from "@alchemy.run/convex";
import {
  type BaseRuntimeContext,
  RuntimeContext,
  unpackEnvValue,
} from "alchemy/RuntimeContext";
import { StackContext } from "alchemy/StackContext";
import { Stage } from "alchemy/Stage";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import refs from "./confect/_generated/refs";
import { Rejected } from "./confect/ledger.spec";
import * as AlchemyCallers from "./src/AlchemyCallers";

declare global {
  var __ALCHEMY_RUNTIME__: boolean | undefined;
}
globalThis.__ALCHEMY_RUNTIME__ = true;

const Backend = Effect.gen(function* () {
  const project = yield* Convex.Project("Project");
  return yield* Convex.Deployment("Backend", { project, type: "preview" });
});

const env: Record<string, string | undefined> = { ...process.env };
const runtime: BaseRuntimeContext = {
  Type: "Prototype.Host",
  id: "Host",
  env: {},
  get: <T>(key: string) => Effect.sync(() => unpackEnvValue<T>(env[key])),
  set: (key) =>
    Effect.sync(() => {
      console.log("binding reads variable:", key);
      return key;
    }),
};

const entryArgs = {
  entry: { at: DateTime.makeUnsafe("2026-12-06T00:00:00Z"), count: 41n },
};

const viaAlchemyClients = Effect.gen(function* () {
  console.log(
    "--- Alchemy's RunQuery / RunMutation / RunAction clients, Confect refs",
  );
  const query = AlchemyCallers.query(yield* Convex.RunQuery(Backend));
  const mutation = AlchemyCallers.mutation(yield* Convex.RunMutation(Backend));
  const action = AlchemyCallers.action(yield* Convex.RunAction(Backend));

  console.log(
    "mutation:",
    yield* mutation(refs.public.ledger.record, { body: "hello" }),
  );
  const rejected = yield* mutation(refs.public.ledger.record, {
    body: "",
  }).pipe(Effect.flip);
  console.log(
    "failure: ",
    rejected instanceof Rejected,
    JSON.stringify(rejected),
  );
  console.log(
    "action:  ",
    yield* action(refs.public.ledger.shout, { body: "hi" }),
  );
  const lossy = yield* query(refs.public.ledger.next, entryArgs).pipe(
    Effect.flip,
  );
  console.log(
    "query:    fails,",
    String(lossy).split("\n").slice(0, 2).join(" "),
  );
});

const viaConfectClient = Effect.gen(function* () {
  console.log("--- Alchemy's Connect binding, Confect's own HTTP client");
  const client = yield* AlchemyCallers.httpClient(
    yield* Convex.Connect(Backend),
  );

  const entry = yield* client.query(refs.public.ledger.next, entryArgs);
  console.log(
    "query:   ",
    DateTime.formatIso(entry.at),
    entry.count,
    typeof entry.count,
  );
  console.log(
    "mutation:",
    yield* client.mutation(refs.public.ledger.record, { body: "again" }),
  );
  const rejected = yield* client
    .mutation(refs.public.ledger.record, { body: "" })
    .pipe(Effect.flip);
  console.log(
    "failure: ",
    rejected instanceof Rejected,
    JSON.stringify(rejected),
  );
  console.log(
    "action:  ",
    yield* client.action(refs.public.ledger.shout, { body: "hi" }),
  );
});

// Declaring a resource names its provider in the types, but a deployed host
// never calls one, so the requirement is erased here as Alchemy does.
const program = Effect.andThen(
  viaAlchemyClients,
  viaConfectClient,
) as Effect.Effect<void, unknown, RuntimeContext>;

await program.pipe(
  Effect.provide(
    Layer.mergeAll(
      Convex.RunQueryHttp,
      Convex.RunMutationHttp,
      Convex.RunActionHttp,
      Convex.ConnectHttp,
    ),
  ),
  Effect.provide(
    Layer.mergeAll(
      Layer.succeed(RuntimeContext, runtime),
      Layer.succeed(StackContext, {
        name: "ConfectBindingsPrototype",
        stage: "live_user",
        bindings: {},
        resources: {},
        actions: {},
      }),
      Layer.succeed(Stage, "live_user"),
    ),
  ),
  Effect.runPromise,
);
