import { Ref } from "@confect/core";
import { Assert, Test } from "effect/testing";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import refs from "confect-local-backend/refs";
import * as LocalBackend from "confect-local-backend/LocalBackend";

export default Test.root("documentIds")(function* () {
  yield* Test.suite({
    label: "DocumentIds inside the Convex isolate",
    shared: LocalBackend.layer,
  })(function* () {
    yield* Test.test(
      "identifies deleted document IDs in queries and mutations without requiring existence",
    )(function* () {
      const { client } = yield* LocalBackend.LocalBackend;
      const functions = refs.public.groups.documentIds;
      const id = yield* Effect.promise(() =>
        client.mutation(
          Ref.getFunctionReference(functions.createAndDelete),
          {},
        ),
      );
      const expected = {
        parsed: id,
        identified: { table: "transactionNotes", id },
      };
      const promiseResult = yield* Effect.promise(() =>
        client.query(Ref.getFunctionReference(functions.inspect), {
          table: "transactionNotes",
          input: id,
        }),
      );
      Assert.equals(promiseResult, expected);
      const promiseResult2 = yield* Effect.promise(() =>
        client.mutation(
          Ref.getFunctionReference(functions.inspectFromMutation),
          { table: "transactionNotes", input: id },
        ),
      );
      Assert.equals(promiseResult2, expected);
    });

    for (const table of [
      "transactionNotes",
      "_storage",
      "_scheduled_functions",
    ] as const) {
      yield* Test.test(
        `rejects legacy strings and validates modern ${table} IDs`,
      )(function* () {
        const { client } = yield* LocalBackend.LocalBackend;
        const inspect = Ref.getFunctionReference(
          refs.public.groups.documentIds.inspect,
        );
        const legacy = yield* Effect.promise(() =>
          client.query(inspect, { table, input: "LZ_YyWnYaZSFKTnOpihMPA" }),
        );
        Assert.isNull(legacy.parsed);
        Assert.isNull(legacy.identified);
        const input = yield* Effect.promise(() =>
          client.query(
            Ref.getFunctionReference(
              refs.public.groups.documentIds.nativeSampleId,
            ),
            { table, input: "LZ_YyWnYaZSFKTnOpihMPA" },
          ),
        );
        Assert.notNull(input);
        const promiseResult3 = yield* Effect.promise(() =>
          client.query(inspect, { table, input }),
        );
        Assert.equals(promiseResult3, {
          parsed: input,
          identified: { table, id: input },
        });
        const wrongTable =
          table === "_storage" ? "transactionNotes" : "_storage";
        const promiseResult4 = yield* Effect.promise(() =>
          client.query(inspect, { table: wrongTable, input }),
        );
        Assert.equals(promiseResult4, {
          parsed: null,
          identified: { table, id: input },
        });
      });
    }

    for (const input of ["", "not-an-id"]) {
      yield* Test.test(
        `returns None for malformed input ${Formatter.formatJson(input)}`,
      )(function* () {
        const { client } = yield* LocalBackend.LocalBackend;
        const promiseResult5 = yield* Effect.promise(() =>
          client.query(
            Ref.getFunctionReference(refs.public.groups.documentIds.inspect),
            { table: "transactionNotes", input },
          ),
        );
        Assert.equals(promiseResult5, {
          parsed: null,
          identified: null,
        });
      });
    }
  });
});
