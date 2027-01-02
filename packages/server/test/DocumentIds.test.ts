import { Assert, Spy, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import { format } from "node:util";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as DatabaseSchema from "@confect/server/DatabaseSchema";
import * as DocumentIds from "@confect/server/DocumentIds";
import * as Table from "@confect/server/Table";
import { GenericId } from "@confect/core/GenericId";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const schema = DatabaseSchema.make({
  notes: Table.make(() => Schema.Struct({ text: Schema.String }))("notes"),
  users: Table.make(() => Schema.Struct({ name: Schema.String }))("users"),
});

const tableNames = ["notes", "users"] as const;

const normalize = <Name extends string>(
  table: Name,
  input: string,
): GenericId<Name> | null =>
  input === `${table}:id` || input === "legacy"
    ? GenericId(table).make(`${table}:id`)
    : null;

const makeNative = () => {
  const native = {
    normalizeId: Spy.make<typeof normalize>(function (
      this: unknown,
      table,
      input,
    ) {
      Assert.strictEquals(this, native);
      return normalize(table, input);
    }),
    get: () => {
      throw new Error("DocumentIds must not fetch documents");
    },
    query: () => {
      throw new Error("DocumentIds must not query documents");
    },
    system: {
      normalizeId: Spy.make<typeof normalize>(function (
        this: unknown,
        table,
        input,
      ) {
        Assert.strictEquals(this, native.system);
        return normalize(table, input);
      }),
      get: () => {
        throw new Error("DocumentIds must not fetch system documents");
      },
      query: () => {
        throw new Error("DocumentIds must not query system documents");
      },
    },
  };
  return native;
};

export default Test.root("DocumentIds")(function* () {
  yield* Test.suite("DocumentIds")(function* () {
    yield* Test.test(
      "keeps schemas and native calls lazy and preserves receivers",
    )(function* () {
      const fields = Spy.make<() => Schema.Struct<{ text: Schema.String }>>(
        () => Schema.Struct({ text: Schema.String }),
      );
      const databaseSchema = DatabaseSchema.make({
        notes: Table.make(fields)("notes"),
      });
      const native = makeNative();
      const names = [DatabaseSchema.tables(databaseSchema).notes.tableName];
      const scan = Spy.make(names[Symbol.iterator]);
      names[Symbol.iterator] = scan;
      const layer = DocumentIds.layer(names, native);
      Assert.strictEquals(Spy.calls(fields).length, 0);
      Assert.strictEquals(Spy.calls(native.normalizeId).length, 0);

      const services = yield* Layer.build(layer);
      const ids = Context.get(
        services,
        DocumentIds.DocumentIds<typeof databaseSchema>(),
      );
      const parsed = ids.parse("notes", "notes:id");
      const identified = ids.identify("_storage:id");
      Assert.strictEquals(Spy.calls(native.normalizeId).length, 0);
      Assert.strictEquals(Spy.calls(native.system.normalizeId).length, 0);
      const parsedResult = yield* parsed;
      Assert.equals(parsedResult, Option.some("notes:id"));
      const parsedResult2 = yield* parsed;
      Assert.equals(parsedResult2, Option.some("notes:id"));
      Assert.strictEquals(Spy.calls(native.normalizeId).length, 2);
      Assert.strictEquals(Spy.calls(scan).length, 0);
      const identifiedResult = yield* identified;
      Assert.strictEquals(Spy.calls(scan).length, 1);
      Assert.equals(
        identifiedResult,
        Option.some({
          table: "_storage",
          id: GenericId("_storage").make("_storage:id"),
        }),
      );

      Assert.strictEquals(Spy.calls(fields).length, 0);
    });

    for (const table of [
      "notes",
      "users",
      "_storage",
      "_scheduled_functions",
    ] as const) {
      yield* Test.test(
        `parses and identifies modern ${table} IDs without conversion`,
      )(function* () {
        const ids = DocumentIds.make(tableNames, makeNative());
        const input = `${table}:id`;
        const parseResult = yield* ids.parse(table, input);
        Assert.equals(parseResult, Option.some(input));
        const identifyResult = yield* ids.identify(input);
        Assert.equals(identifyResult, Option.some({ table, id: input }));
      });
    }

    for (const input of [
      "",
      "invalid",
      "unknown:id",
      "NOTES:ID",
      " notes:id",
    ]) {
      yield* Test.test(
        `returns None for unrecognized input ${format("%j", input)}`,
      )(function* () {
        const ids = DocumentIds.make(tableNames, makeNative());
        const parseResult2 = yield* ids.parse("notes", input);
        Assert.equals(parseResult2, Option.none());
        const identifyResult2 = yield* ids.identify(input);
        Assert.equals(identifyResult2, Option.none());
      });
    }

    yield* Test.test(
      "rejects another table's ID and legacy strings requiring conversion",
    )(function* () {
      const ids = DocumentIds.make(tableNames, makeNative());
      const parseResult3 = yield* ids.parse("notes", "users:id");
      Assert.equals(parseResult3, Option.none());
      const parseResult4 = yield* ids.parse("notes", "legacy");
      Assert.equals(parseResult4, Option.none());
      const identifyResult3 = yield* ids.identify("legacy");
      Assert.equals(identifyResult3, Option.none());
    });

    yield* Test.test(
      "searches only known tables, short-circuits, and routes system IDs separately",
    )(function* () {
      const native = makeNative();
      const ids = DocumentIds.make(tableNames, native);
      const identifyResult4 = yield* ids.identify("missing");
      Assert.equals(identifyResult4, Option.none());
      Assert.strictEquals(Spy.calls(native.normalizeId).length, 2);
      Assert.containsAll(Spy.args(native.normalizeId), [
        ["notes", "missing"],
        ["users", "missing"],
      ]);
      Assert.strictEquals(Spy.calls(native.system.normalizeId).length, 2);
      Assert.containsAll(Spy.args(native.system.normalizeId), [
        ["_scheduled_functions", "missing"],
        ["_storage", "missing"],
      ]);

      const matchAnyTable = Spy.make<typeof normalize>((table, input) =>
        GenericId(table).make(input),
      );
      native.normalizeId = matchAnyTable;
      native.system.normalizeId = matchAnyTable;
      const identifyResult5 = yield* ids.identify("matching-id");
      Assert.strictEquals(Option.isSome(identifyResult5), true);
      Assert.strictEquals(Spy.calls(matchAnyTable).length, 1);
    });

    yield* Test.test(
      "supports public system IDs with an empty application schema",
    )(function* () {
      const native = makeNative();
      const ids = DocumentIds.make([], native);
      const identifyResult6 = yield* ids.identify("_storage:id");
      Assert.equals(
        identifyResult6,
        Option.some({
          table: "_storage",
          id: GenericId("_storage").make("_storage:id"),
        }),
      );
      Assert.strictEquals(Spy.calls(native.normalizeId).length, 0);
      expectTypeOf<Parameters<typeof ids.parse>[0]>().toEqualTypeOf<
        "_storage" | "_scheduled_functions"
      >();
    });

    yield* Test.test("preserves unexpected native failures as defects")(
      function* () {
        const failure = new Error("native lookup failed");
        const native = makeNative();
        native.normalizeId = () => {
          throw failure;
        };
        native.system.normalizeId = native.normalizeId;
        const ids = DocumentIds.make(tableNames, native);
        const pipeResult = yield* ids
          .parse("notes", "notes:id")
          .pipe(Effect.catchDefect(Effect.succeed));
        Assert.strictEquals(pipeResult, failure);
        const pipeResult2 = yield* ids
          .identify("notes:id")
          .pipe(Effect.catchDefect(Effect.succeed));
        Assert.strictEquals(pipeResult2, failure);
        const pipeResult3 = yield* ids
          .parse("_storage", "_storage:id")
          .pipe(Effect.catchDefect(Effect.succeed));
        Assert.strictEquals(pipeResult3, failure);
      },
    );

    yield* Test.test(
      "preserves table-specific IDs and correlated identification results",
    )(function* () {
      const services = yield* Layer.build(
        DocumentIds.layer(tableNames, makeNative()),
      );
      const ids = Context.get(
        services,
        DocumentIds.DocumentIds<typeof schema>(),
      );
      expectTypeOf(ids.parse("notes", "input")).toEqualTypeOf<
        Effect.Effect<Option.Option<GenericId<"notes">>>
      >();
      expectTypeOf(ids.parse("_storage", "input")).toEqualTypeOf<
        Effect.Effect<Option.Option<GenericId<"_storage">>>
      >();
      expectTypeOf<"unknown">().not.toExtend<Parameters<typeof ids.parse>[0]>();
      expectTypeOf<keyof typeof ids>().toEqualTypeOf<"parse" | "identify">();
      const identified = yield* ids.identify("users:id");
      expectTypeOf(identified).toEqualTypeOf<
        Option.Option<
          | { readonly table: "notes"; readonly id: GenericId<"notes"> }
          | { readonly table: "users"; readonly id: GenericId<"users"> }
          | {
              readonly table: "_storage";
              readonly id: GenericId<"_storage">;
            }
          | {
              readonly table: "_scheduled_functions";
              readonly id: GenericId<"_scheduled_functions">;
            }
        >
      >();
      Assert.strictEquals(Option.isSome(identified), true);
      if (Option.isSome(identified) && identified.value.table === "users") {
        expectTypeOf(identified.value.id).toEqualTypeOf<GenericId<"users">>();
      }
    });
  });
});
