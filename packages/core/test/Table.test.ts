import { expectTypeOf } from "expect-type";
import { Assert, Spy, Test } from "effect/testing";

import * as Schema from "effect/Schema";
import * as Table from "@confect/core/Table";

const textFields = () => Schema.Struct({ text: Schema.String });
export default Test.root("Table")(function* () {
  yield* Test.suite("Table")(function* () {
    yield* Test.fn(
      "indexes a 45-member literal union without forcing schemas or widening field paths",
    )(() => {
      const members = [
        "member_01",
        "member_02",
        "member_03",
        "member_04",
        "member_05",
        "member_06",
        "member_07",
        "member_08",
        "member_09",
        "member_10",
        "member_11",
        "member_12",
        "member_13",
        "member_14",
        "member_15",
        "member_16",
        "member_17",
        "member_18",
        "member_19",
        "member_20",
        "member_21",
        "member_22",
        "member_23",
        "member_24",
        "member_25",
        "member_26",
        "member_27",
        "member_28",
        "member_29",
        "member_30",
        "member_31",
        "member_32",
        "member_33",
        "member_34",
        "member_35",
        "member_36",
        "member_37",
        "member_38",
        "member_39",
        "member_40",
        "member_41",
        "member_42",
        "member_43",
        "member_44",
        "member_45",
      ] as const;
      let evaluations = 0;
      const unnamed = Table.make(() => {
        evaluations += 1;
        return Schema.Struct({ code: Schema.Literals(members) });
      }).index("by_code", ["code"]);
      const table = unnamed("wide");
      Assert.strictEquals(evaluations, 0);
      Assert.equals(table.indexes.by_code, ["code"]);
      expectTypeOf<typeof table.Doc.Type.code>().toEqualTypeOf<
        (typeof members)[number]
      >();
      expectTypeOf(table.indexes.by_code).toEqualTypeOf<
        ["code", "_creationTime"]
      >();
      expectTypeOf<
        Table.TableValidator<typeof table>["fieldPaths"]
      >().toEqualTypeOf<"code">();
      Assert.strictEquals(
        Schema.decodeExit(table.Fields)({ code: "member_45" })._tag,
        "Success",
      );
      Assert.strictEquals(
        Schema.decodeUnknownExit(table.Fields)({ code: "not-a-member" })._tag,
        "Failure",
      );
      Assert.strictEquals(evaluations, 1);
    });

    yield* Test.fn("preserves top-level field checks in Doc")(() => {
      const Range = Schema.Struct({
        min: Schema.Finite,
        max: Schema.Finite,
      }).check(
        Schema.makeFilter(({ min, max }) => min <= max || "min must be <= max"),
      );
      const ranges = Table.make(() => Range)("ranges");
      const invalidFields = { min: 10, max: 1 };
      const invalidDocument = {
        ...invalidFields,
        _id: "some-id",
        _creationTime: 1,
      };

      Assert.strictEquals(ranges.Fields, Range);
      Assert.strictEquals(
        Schema.decodeExit(Range)(invalidFields)._tag,
        "Failure",
      );
      Assert.strictEquals(
        Schema.decodeExit(ranges.Fields)(invalidFields)._tag,
        "Failure",
      );
      Assert.strictEquals(
        Schema.decodeUnknownExit(ranges.Doc)(invalidDocument)._tag,
        "Failure",
      );
    });

    yield* Test.suite("UnnamedTable callable shape")(function* () {
      yield* Test.fn("Table.make(lazyFields) returns an UnnamedTable")(() => {
        const unnamed = Table.make(textFields);
        Assert.strictEquals(typeof unnamed.name, "string");
        Assert.strictEquals(Table.isUnnamedTable(unnamed), true);
        Assert.strictEquals(Table.isTable(unnamed), false);
        // No `tableName` property on the unnamed callable, so the discriminator
        // is `tableName` presence—not `name`, which every JS function has
        // (Function.prototype.name) and which would silently mislead any
        // hasProperty-style predicate.
        Assert.strictEquals("tableName" in unnamed, false);
      });

      yield* Test.fn("chaining .index() stays unnamed")(() => {
        const unnamedWithIndex = Table.make(textFields).index("by_text", [
          "text",
        ]);
        Assert.strictEquals(Table.isUnnamedTable(unnamedWithIndex), true);
        Assert.strictEquals(Table.isTable(unnamedWithIndex), false);
      });

      yield* Test.fn(
        "invoking the callable with a name produces a bound Table",
      )(() => {
        const named = Table.make(textFields)("notes");
        Assert.strictEquals(Table.isTable(named), true);
        Assert.strictEquals(Table.isUnnamedTable(named), false);
        Assert.strictEquals(named.tableName, "notes");
        expectTypeOf(named.tableName).toEqualTypeOf<"notes">();
      });

      yield* Test.fn(
        "invoking the same UnnamedTable with different names produces distinct Tables",
      )(() => {
        const unnamed = Table.make(textFields);
        const a = unnamed("notes_a");
        const b = unnamed("notes_b");
        Assert.strictEquals(a.tableName, "notes_a");
        Assert.strictEquals(b.tableName, "notes_b");
        expectTypeOf(a.tableName).toEqualTypeOf<"notes_a">();
        expectTypeOf(b.tableName).toEqualTypeOf<"notes_b">();
      });
    });

    yield* Test.suite("lazy accessors")(function* () {
      yield* Test.fn(
        "builds indexes and binds a name without forcing Fields, then memoizes the schema",
      )(() => {
        const fields = Schema.Struct({
          text: Schema.String,
          embedding: Schema.Array(Schema.Finite),
        });
        const lazyFields = Spy.make<() => typeof fields>(() => fields);
        const notes = Table.make(lazyFields)
          .index("by_text", ["text"])
          .searchIndex("text", { searchField: "text" })
          .vectorIndex("by_embedding", {
            vectorField: "embedding",
            dimensions: 3,
          })("notes");

        Assert.strictEquals(Spy.calls(lazyFields).length, 0);
        Assert.strictEquals(notes.Fields, fields);
        Assert.strictEquals(notes.Fields, fields);
        Assert.strictEquals(Spy.calls(lazyFields).length, 1);
      });

      yield* Test.fn(
        "`Doc` forces `Fields` once and is `===`-stable across accesses",
      )(() => {
        const lazyFields = Spy.make<
          () => Schema.Struct<{ readonly text: typeof Schema.String }>
        >(() => Schema.Struct({ text: Schema.String }));
        const notes = Table.make(lazyFields)("notes");
        const firstDoc = notes.Doc;
        const secondDoc = notes.Doc;
        Assert.strictEquals(firstDoc, secondDoc);
        // `Doc` forces `Fields` once; `Fields` itself is still cached, so
        // reading it after `Doc` should not bump the counter.
        const fields = notes.Fields;
        Assert.strictEquals(Schema.isSchema(fields), true);
        Assert.strictEquals(Spy.calls(lazyFields).length, 1);
      });
    });
  });
});
