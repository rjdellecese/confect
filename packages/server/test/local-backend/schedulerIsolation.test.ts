/**
 * End-to-end test of Effect's cooperative fiber yielding inside Convex's real
 * query/mutation isolate, which bans `setTimeout` and has no `setImmediate`.
 * The fixture handlers run well past `MaxOpsBeforeYield` (2048) fiber
 * operations, forcing scheduler yields mid-handler; without the microtask
 * scheduler that `RegisteredConvexFunction` installs, the backend rejects with
 * "Can't use setTimeout in queries and mutations."
 */

import { Ref } from "@confect/core";
import { Assert, Test } from "effect/testing";
import * as Effect from "effect/Effect";
import refs from "confect-local-backend/refs";
import * as LocalBackend from "confect-local-backend/LocalBackend";

// The fixtures sum 1..5000.
const expectedSum = (5000 * 5001) / 2;

export default Test.root("schedulerIsolation")(function* () {
  yield* Test.suite({
    label: "Effect scheduler inside the Convex isolate",
    shared: LocalBackend.layer,
  })(function* () {
    yield* Test.test("a query exceeding the fiber op budget succeeds")(
      function* () {
        const { client } = yield* LocalBackend.LocalBackend;
        const result = yield* Effect.promise(() =>
          client.query(
            Ref.getFunctionReference(
              refs.public.groups.scheduling.manyOpsQuery,
            ),
            {},
          ),
        );
        Assert.strictEquals(result, expectedSum);
      },
    );

    yield* Test.test("a mutation exceeding the fiber op budget succeeds")(
      function* () {
        const { client } = yield* LocalBackend.LocalBackend;
        const result = yield* Effect.promise(() =>
          client.mutation(
            Ref.getFunctionReference(
              refs.public.groups.scheduling.manyOpsMutation,
            ),
            {},
          ),
        );
        Assert.strictEquals(result, expectedSum);
      },
    );
  });
});
