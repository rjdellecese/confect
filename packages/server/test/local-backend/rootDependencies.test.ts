import { Ref } from "@confect/core";
import { Assert, Test } from "effect/testing";
import * as Effect from "effect/Effect";
import * as os from "node:os";
import refs from "confect-local-backend/refs";
import * as LocalBackend from "confect-local-backend/LocalBackend";

export default Test.root("rootDependencies")(function* () {
  yield* Test.suite({
    label: "root dependencies inside a deployment",
    shared: LocalBackend.layer,
  })(function* () {
    yield* Test.test(
      "provides the services of confect/dependencies.ts to queries, mutations, and Node actions",
    )(function* () {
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
      Assert.equals(
        [fromQuery, fromMutation, fromNodeAction],
        ["Howdy, query", "Howdy, mutation", "Howdy, node"],
      );
    });

    yield* Test.test(
      "provides the services of confect/dependencies.query.ts to queries and of confect/dependencies.nodeAction.ts to Node actions",
    )(function* () {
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
      Assert.equals(
        [fromQuery, fromNodeAction],
        ["Howdy, query?", `Howdy, node on ${os.platform()}`],
      );
    });
  });
});
