import { Ref } from "@confect/core";
import { rejects } from "node:assert/strict";
import { Assert, Test } from "effect/testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import refs from "confect-local-backend/refs";
import * as LocalBackend from "confect-local-backend/LocalBackend";

const functions = refs.public.groups.transactions;

export default Test.root("transactionControls")(function* () {
  yield* Test.suite({
    label: "transaction controls",
    shared: LocalBackend.layer,
  })(function* () {
    yield* Test.test("enforces nested query limits in queries and mutations")(
      function* () {
        const { client } = yield* LocalBackend.LocalBackend;
        const caseId = "read-limits";
        yield* Effect.promise(() =>
          client.mutation(Ref.getFunctionReference(functions.seed), {
            caseId,
            count: 2,
          }),
        );
        const promiseResult = yield* Effect.promise(() =>
          client.query(Ref.getFunctionReference(functions.limitedRead), {
            caseId,
            limit: 10,
          }),
        );
        Assert.equals(promiseResult, ["seed-0", "seed-1"]);
        const promiseResult2 = yield* Effect.promise(() =>
          client.mutation(
            Ref.getFunctionReference(functions.limitedReadFromMutation),
            { caseId, limit: 10 },
          ),
        );
        Assert.equals(promiseResult2, ["seed-0", "seed-1"]);
        yield* Effect.promise(() =>
          rejects(
            client.query(Ref.getFunctionReference(functions.limitedRead), {
              caseId,
              limit: 1,
            }),
            /documents read/i,
          ),
        );
        yield* Effect.promise(() =>
          rejects(
            client.mutation(
              Ref.getFunctionReference(functions.limitedReadFromMutation),
              { caseId, limit: 1 },
            ),
            /documents read/i,
          ),
        );
      },
    );

    yield* Test.test("enforces nested mutation write limits")(function* () {
      const { client } = yield* LocalBackend.LocalBackend;
      const caseId = "write-limits";
      yield* Effect.promise(() =>
        client.mutation(Ref.getFunctionReference(functions.seed), {
          caseId,
          count: 0,
        }),
      );
      yield* Effect.promise(() =>
        rejects(
          client.mutation(Ref.getFunctionReference(functions.limitedWrite), {
            caseId,
            limit: 0,
          }),
          /Too many writes in a single function execution \(limit: 0\)/,
        ),
      );
      const promiseResult3 = yield* Effect.promise(() =>
        client.query(Ref.getFunctionReference(functions.limitedRead), {
          caseId,
          limit: 10,
        }),
      );
      Assert.equals(promiseResult3, []);
      yield* Effect.promise(() =>
        client.mutation(Ref.getFunctionReference(functions.limitedWrite), {
          caseId,
          limit: 1,
        }),
      );
      const promiseResult4 = yield* Effect.promise(() =>
        client.query(Ref.getFunctionReference(functions.limitedRead), {
          caseId,
          limit: 10,
        }),
      );
      Assert.equals(promiseResult4, ["child"]);
    });

    yield* Test.test(
      "decodes a nested mutation error and rolls back only its writes",
    )(function* () {
      const { client } = yield* LocalBackend.LocalBackend;
      const caseId = "rollback";
      yield* Effect.promise(() =>
        client.mutation(Ref.getFunctionReference(functions.seed), {
          caseId,
          count: 0,
        }),
      );
      const promiseResult5 = yield* Effect.promise(() =>
        client.mutation(Ref.getFunctionReference(functions.rollback), {
          caseId,
        }),
      );
      Assert.isTrue(promiseResult5);
      const promiseResult6 = yield* Effect.promise(() =>
        client.query(Ref.getFunctionReference(functions.limitedRead), {
          caseId,
          limit: 10,
        }),
      );
      Assert.equals(promiseResult6, ["parent"]);
    });

    yield* Test.test(
      "uses the mutation's pending writes unless a stale snapshot is requested",
    )(function* () {
      const { client } = yield* LocalBackend.LocalBackend;
      for (const stale of [false, true]) {
        const caseId = `stale-${stale}`;
        yield* Effect.promise(() =>
          client.mutation(Ref.getFunctionReference(functions.seed), {
            caseId,
            count: 1,
          }),
        );
        const values = yield* Effect.promise(() =>
          client.mutation(Ref.getFunctionReference(functions.staleRead), {
            caseId,
            stale,
          }),
        );
        if (stale) {
          Assert.isFalse(Array.contains(values, "uncommitted"));
        } else {
          Assert.equals(values, ["seed-0", "uncommitted"]);
        }
      }
    });

    yield* Test.test(
      "keeps the commit timestamp placeholder pending inside the mutation and resolves it at commit",
    )(function* () {
      const { client } = yield* LocalBackend.LocalBackend;
      const caseId = "commit-ts";
      const record = (label: string) =>
        Effect.promise(() =>
          client.mutation(Ref.getFunctionReference(functions.recordCommit), {
            caseId,
            label,
          }),
        );

      const first = yield* record("first");
      const second = yield* record("second");
      const commits = yield* Effect.promise(() =>
        client.query(Ref.getFunctionReference(functions.commits), {
          caseId,
        }),
      );

      Assert.isTrue(first.pendingWhileRunning);
      Assert.strictEquals(typeof first.committedAt, "bigint");
      Assert.strictEquals(first.nested, first.committedAt);
      Assert.isTrue(second.pendingWhileRunning);
      Assert.strictEquals(typeof second.committedAt, "bigint");
      Assert.isTrue(second.committedAt > first.committedAt);
      const recent = Array.filter(
        commits,
        ({ committedAt }) => committedAt >= first.committedAt,
      );
      const expected = [
        { label: "first (patched)", committedAt: first.committedAt },
        { label: "first (nested)", committedAt: first.committedAt },
        { label: "second (patched)", committedAt: second.committedAt },
        { label: "second (nested)", committedAt: second.committedAt },
      ];
      Assert.equals(recent, expected);
    });
  });
});
