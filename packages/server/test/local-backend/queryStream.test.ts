import type { Cursor } from "@confect/core";
import { Ref } from "@confect/core";
import { expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import refs from "confect-local-backend/refs";
import * as LocalBackend from "confect-local-backend/LocalBackend";

const functions = refs.public.groups.queryStream;

layer(LocalBackend.layer, { timeout: "120 seconds" })(
  "QueryStream on Convex",
  (it) => {
    it.effect(
      "paginates an index on a missing field named like an inherited property",
      () =>
        Effect.gen(function* () {
          const { client } = yield* LocalBackend.LocalBackend;
          const caseId = "inherited-property-name";
          yield* Effect.promise(() =>
            client.mutation(Ref.getFunctionReference(functions.seed), {
              caseId,
              notes: [
                { label: "first missing" },
                { label: "present", constructor: 1 },
                { label: "second missing" },
              ],
            }),
          );

          const paginate = (
            cursor: Cursor.Cursor | null,
            pages: ReadonlyArray<ReadonlyArray<string>>,
          ): Effect.Effect<ReadonlyArray<ReadonlyArray<string>>> =>
            Ref.runWithCodec(
              functions.paginateByConstructor,
              { caseId, paginationOpts: { numItems: 1, cursor } },
              (ref, args) => client.query(ref, args),
            ).pipe(
              Effect.orDie,
              Effect.flatMap((result) => {
                const collected = Array.append(
                  pages,
                  Array.map(result.page, (note) => note.label),
                );
                return result.isDone
                  ? Effect.succeed(collected)
                  : paginate(result.continueCursor, collected);
              }),
            );

          const pages = yield* paginate(null, []);
          expect(pages).toEqual([
            ["first missing"],
            ["second missing"],
            ["present"],
            [],
          ]);
        }),
    );
  },
);
