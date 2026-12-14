import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import * as Table from "@confect/core/Table";
import type { GenericId } from "@confect/core/GenericId";
import { vi } from "vitest";

const textFields = () => Schema.Struct({ text: Schema.String });

describe("Table", () => {
  it("binds document system IDs without evaluating the table early", () => {
    const fields = vi.fn<typeof textFields>(textFields);
    const definition = Table.make(fields);
    const local = definition("items", "definition:counter");
    const app = definition("items");
    expect(fields).not.toHaveBeenCalled();
    type Id = GenericId<"items", "definition:counter">;
    expectTypeOf<typeof local.Doc.Type._id>().toEqualTypeOf<Id>();
    expectTypeOf<typeof local.Doc.Encoded._id>().toEqualTypeOf<Id>();
    expectTypeOf<Id>().not.toExtend<typeof app.Doc.Type._id>();
    expect(local.Doc).toBe(local.Doc);
    expect(fields).toHaveBeenCalledOnce();
  });

  it("indexes a 45-member literal union without forcing schemas or widening field paths", () => {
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
    expect(evaluations).toBe(0);
    expect(table.indexes.by_code).toEqual(["code"]);
    expectTypeOf<typeof table.Doc.Type.code>().toEqualTypeOf<
      (typeof members)[number]
    >();
    expectTypeOf(table.indexes.by_code).toEqualTypeOf<
      ["code", "_creationTime"]
    >();
    expectTypeOf<
      Table.TableValidator<typeof table>["fieldPaths"]
    >().toEqualTypeOf<"code">();
    expect(Schema.decodeExit(table.Fields)({ code: "member_45" })._tag).toBe(
      "Success",
    );
    expect(
      Schema.decodeUnknownExit(table.Fields)({ code: "not-a-member" })._tag,
    ).toBe("Failure");
    expect(evaluations).toBe(1);
  });

  it("preserves top-level field checks in Doc", () => {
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

    expect(ranges.Fields).toBe(Range);
    expect(Schema.decodeExit(Range)(invalidFields)._tag).toBe("Failure");
    expect(Schema.decodeExit(ranges.Fields)(invalidFields)._tag).toBe(
      "Failure",
    );
    expect(Schema.decodeUnknownExit(ranges.Doc)(invalidDocument)._tag).toBe(
      "Failure",
    );
  });

  describe("UnnamedTable callable shape", () => {
    it("Table.make(lazyFields) returns an UnnamedTable", () => {
      const unnamed = Table.make(textFields);
      expect(typeof unnamed.name).toBe("string");
      expect(Table.isUnnamedTable(unnamed)).toBe(true);
      expect(Table.isTable(unnamed)).toBe(false);
      // No `tableName` property on the unnamed callable, so the discriminator
      // is `tableName` presence—not `name`, which every JS function has
      // (Function.prototype.name) and which would silently mislead any
      // hasProperty-style predicate.
      expect("tableName" in unnamed).toBe(false);
    });

    it("chaining .index() stays unnamed", () => {
      const unnamedWithIndex = Table.make(textFields).index("by_text", [
        "text",
      ]);
      expect(Table.isUnnamedTable(unnamedWithIndex)).toBe(true);
      expect(Table.isTable(unnamedWithIndex)).toBe(false);
    });

    it("invoking the callable with a name produces a bound Table", () => {
      const named = Table.make(textFields)("notes");
      expect(Table.isTable(named)).toBe(true);
      expect(Table.isUnnamedTable(named)).toBe(false);
      expect(named.tableName).toBe("notes");
      expectTypeOf(named.tableName).toEqualTypeOf<"notes">();
    });

    it("invoking the same UnnamedTable with different names produces distinct Tables", () => {
      const unnamed = Table.make(textFields);
      const a = unnamed("notes_a");
      const b = unnamed("notes_b");
      expect(a.tableName).toBe("notes_a");
      expect(b.tableName).toBe("notes_b");
      expectTypeOf(a.tableName).toEqualTypeOf<"notes_a">();
      expectTypeOf(b.tableName).toEqualTypeOf<"notes_b">();
    });
  });

  describe("lazy accessors", () => {
    it("builds indexes and binds a name without forcing Fields, then memoizes the schema", () => {
      const fields = Schema.Struct({
        text: Schema.String,
        embedding: Schema.Array(Schema.Finite),
      });
      const lazyFields = vi.fn<() => typeof fields>(() => fields);
      const notes = Table.make(lazyFields)
        .index("by_text", ["text"])
        .searchIndex("text", { searchField: "text" })
        .vectorIndex("by_embedding", {
          vectorField: "embedding",
          dimensions: 3,
        })("notes");

      expect(lazyFields).not.toHaveBeenCalled();
      expect(notes.Fields).toBe(fields);
      expect(notes.Fields).toBe(fields);
      expect(lazyFields).toHaveBeenCalledTimes(1);
    });

    it("`Doc` forces `Fields` once and is `===`-stable across accesses", () => {
      const lazyFields = vi.fn<
        () => Schema.Struct<{ readonly text: typeof Schema.String }>
      >(() => Schema.Struct({ text: Schema.String }));
      const notes = Table.make(lazyFields)("notes");
      const firstDoc = notes.Doc;
      const secondDoc = notes.Doc;
      expect(firstDoc).toBe(secondDoc);
      // `Doc` forces `Fields` once; `Fields` itself is still cached, so
      // reading it after `Doc` should not bump the counter.
      const fields = notes.Fields;
      expect(Schema.isSchema(fields)).toBe(true);
      expect(lazyFields).toHaveBeenCalledTimes(1);
    });
  });
});
