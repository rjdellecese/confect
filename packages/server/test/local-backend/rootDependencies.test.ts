import { Ref } from "@confect/core";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as os from "node:os";
import refs from "confect-local-backend/refs";
import * as LocalBackend from "confect-local-backend/LocalBackend";

layer(LocalBackend.layer, { timeout: "120 seconds" })(
  "root dependencies inside a deployment",
  (it) => {
    it.effect(
      "provides the services of confect/dependencies.ts to queries, mutations, and Node actions",
      () =>
        Effect.gen(function* () {
          const { client } = yield* LocalBackend.LocalBackend;
          const functions = refs.public.groups.rootDependencies;
          const fromQuery = yield* Effect.promise(() =>
            client.query(Ref.getFunctionReference(functions.greet), {
              name: "query",
            }),
          );
          const fromMutation = yield* Effect.promise(() =>
            client.mutation(Ref.getFunctionReference(functions.greetAgain), {
              name: "mutation",
            }),
          );
          const fromNodeAction = yield* Effect.promise(() =>
            client.action(
              Ref.getFunctionReference(refs.public.rootDependenciesNode.greet),
              { name: "node" },
            ),
          );
          expect([fromQuery, fromMutation, fromNodeAction]).toEqual([
            "Howdy, query",
            "Howdy, mutation",
            "Howdy, node",
          ]);
        }),
    );

    it.effect(
      "provides the services of confect/dependencies.query.ts to queries and of confect/dependencies.nodeAction.ts to Node actions",
      () =>
        Effect.gen(function* () {
          const { client } = yield* LocalBackend.LocalBackend;
          const fromQuery = yield* Effect.promise(() =>
            client.query(
              Ref.getFunctionReference(refs.public.groups.rootDependencies.ask),
              { name: "query" },
            ),
          );
          const fromNodeAction = yield* Effect.promise(() =>
            client.action(
              Ref.getFunctionReference(
                refs.public.rootDependenciesNode.greetFromPlatform,
              ),
              { name: "node" },
            ),
          );
          expect([fromQuery, fromNodeAction]).toEqual([
            "Howdy, query?",
            `Howdy, node on ${os.platform()}`,
          ]);
        }),
    );
  },
);
