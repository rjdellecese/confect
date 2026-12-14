import type { GenericId } from "@confect/core/GenericId";
import * as DatabaseSchema from "@confect/server/DatabaseSchema";
import * as MutationCtx from "@confect/server/MutationCtx";
import * as QueryCtx from "@confect/server/QueryCtx";
import * as Table from "@confect/server/Table";
import { expectTypeOf, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const fields = () => Schema.Struct({ amount: Schema.FiniteFromString });

it("round trips component IDs through native reads and writes", () => {
  const owner = "definition:ledger";
  const entries = Table.make(fields)("entries", owner);
  const audit = Table.make(fields)("audit", owner);
  const schema = DatabaseSchema.make({ entries, audit }, owner);
  const Query = QueryCtx.ComponentQueryCtx<typeof schema>();
  const Mutation = MutationCtx.ComponentMutationCtx<typeof schema>();
  type Id = GenericId<"entries", typeof owner>;
  const check = (
    query: typeof Query.Service,
    mutation: typeof Mutation.Service,
    appId: GenericId<"entries">,
    otherId: GenericId<"entries", "definition:other">,
  ) =>
    Effect.gen(function* () {
      const { db } = mutation;
      const id = yield* Effect.promise(() =>
        db.insert("entries", { amount: "7" }),
      );
      expectTypeOf(id).toEqualTypeOf<Id>();
      expectTypeOf(
        query.db.normalizeId("entries", id),
      ).toEqualTypeOf<Id | null>();
      const first = yield* Effect.promise(() =>
        query.db.query("entries").first(),
      );
      if (first !== null) {
        const row = yield* Effect.promise(() =>
          query.db.get("entries", first._id),
        );
        expectTypeOf(row).toEqualTypeOf<typeof first | null>();
        expectTypeOf(first.amount).toEqualTypeOf<string>();
        yield* Effect.promise(() =>
          db.patch("entries", first._id, { amount: "8" }),
        );
        yield* Effect.promise(() => db.replace(first._id, { amount: "9" }));
      }
      const inserted = yield* Effect.promise(() => db.get(id));
      expectTypeOf(inserted).toEqualTypeOf<typeof first>();
      yield* Effect.promise(() => db.delete("entries", id));
      // @ts-expect-error An app ID does not belong to this component.
      yield* Effect.promise(() => db.get("entries", appId));
      // @ts-expect-error An ID from another definition cannot select this row.
      yield* Effect.promise(() => db.delete(otherId));
      // @ts-expect-error A matching document shape does not make the tables interchangeable.
      yield* Effect.promise(() => db.patch("audit", id, { amount: "1" }));
      // @ts-expect-error A native write requires encoded values.
      yield* Effect.promise(() => db.replace(id, { amount: 7 }));
    });
  expectTypeOf(check).toBeFunction();
});
