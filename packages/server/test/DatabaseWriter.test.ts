import type { PatchValue } from "@confect/server/DatabaseWriter";
import * as DatabaseWriter from "@confect/server/DatabaseWriter";
import * as DatabaseSchema from "@confect/server/DatabaseSchema";
import type * as DataModel from "@confect/server/DataModel";
import * as Table from "@confect/server/Table";
import * as CommitTimestamp from "@confect/core/CommitTimestamp";
import type { GenericId as LocalId } from "@confect/core/GenericId";
import { expectTypeOf, it } from "@effect/vitest";
import type { GenericDatabaseWriter, GenericDataModel } from "convex/server";
import type { CommitTsPlaceholder, GenericId } from "convex/values";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

it("scopes inserted IDs and rejects app IDs for writes", () => {
  const owner = "definition:counter";
  const notes = Table.make(() => Schema.Struct({ text: Schema.String }))(
    "notes",
    owner,
  );
  const schema = DatabaseSchema.make({ notes }, owner);
  const check = (
    writer: DatabaseWriter.DatabaseWriterService<typeof schema>,
  ) => {
    const table = writer.table(notes);
    const inserted = table.insert({ text: "a" });
    type Id = LocalId<"notes", typeof owner>;
    expectTypeOf<Effect.Success<typeof inserted>>().toEqualTypeOf<Id>();
    expectTypeOf(table.patch).parameter(0).toEqualTypeOf<Id>();
    expectTypeOf(table.replace).parameter(0).toEqualTypeOf<Id>();
    expectTypeOf(table.delete).parameter(0).toEqualTypeOf<Id>();
    expectTypeOf<GenericId<"notes">>().not.toExtend<Id>();
  };
  expectTypeOf(check).toBeFunction();
});

it("omits system fields from full document patch values", () => {
  type Doc = {
    readonly _id: string;
    readonly _creationTime: number;
    readonly text: string;
    readonly label?: string;
  };

  expectTypeOf<PatchValue<Doc>>().toEqualTypeOf<{
    readonly text?: string;
    readonly label?: string | undefined;
  }>();
  expectTypeOf<keyof PatchValue<Doc>>().toEqualTypeOf<"text" | "label">();
});

it("preserves patch semantics for documents without system fields", () => {
  type Fields = {
    text: string;
    label?: string;
    nested: { _id: string; _creationTime: number };
  };

  expectTypeOf<PatchValue<Fields>>().toEqualTypeOf<{
    text?: string;
    label?: string | undefined;
    nested?: { _id: string; _creationTime: number };
  }>();
});

it("preserves union members when omitting system fields", () => {
  type Doc = { _id: string; _creationTime: number } & (
    | { kind: "text"; text: string }
    | { kind: "image"; url: string; caption?: string }
  );

  expectTypeOf<PatchValue<Doc>>().toEqualTypeOf<
    | { kind?: "text"; text?: string }
    | { kind?: "image"; url?: string; caption?: string | undefined }
  >();
});

it("accepts pending and committed commit timestamps in writes", () => {
  const commitLog = Table.make(() =>
    Schema.Struct({
      label: Schema.String,
      committedAt: CommitTimestamp.CommitTimestamp,
      previous: Schema.optionalKey(CommitTimestamp.CommitTimestamp),
    }),
  )("commitLog");
  const schema = DatabaseSchema.make({ commitLog });
  const check = (
    writer: DatabaseWriter.DatabaseWriterService<typeof schema>,
    id: GenericId<"commitLog">,
    pending: CommitTsPlaceholder,
  ) => {
    const table = writer.table(commitLog);
    const inserted = table.insert({ label: "a", committedAt: pending });
    expectTypeOf<Effect.Success<typeof inserted>>().toEqualTypeOf<
      GenericId<"commitLog">
    >();
    expectTypeOf(
      table.insert({ label: "a", committedAt: 1n, previous: pending }),
    ).toBeObject();
    expectTypeOf(table.patch(id, { committedAt: pending })).toBeObject();
    expectTypeOf(
      table.replace(id, { label: "a", committedAt: pending }),
    ).toBeObject();
    // @ts-expect-error A commit timestamp is a bigint or the placeholder, not a number.
    expectTypeOf(table.insert({ label: "a", committedAt: 1 })).toBeObject();
  };
  expectTypeOf(check).toBeFunction();
});

it("accepts only documents and IDs for the selected application handle", () => {
  const notes = Table.make(() =>
    Schema.Struct({ score: Schema.FiniteFromString }),
  )("notes");
  const users = Table.make(() => Schema.Struct({ name: Schema.String }))(
    "users",
  );
  const schema = DatabaseSchema.make({ notes, users });
  type Model = DataModel.ToConvexDataModel<
    DataModel.FromDatabaseSchema<typeof schema>
  >;
  const check = (
    writer: DatabaseWriter.DatabaseWriterService<typeof schema>,
    native: GenericDatabaseWriter<Model>,
    untyped: GenericDatabaseWriter<GenericDataModel>,
    selected: typeof notes | typeof users,
    noteId: GenericId<"notes">,
  ) => {
    const inserted = writer.table(notes).insert({ score: 42 });
    expectTypeOf<Effect.Success<typeof inserted>>().toEqualTypeOf<
      GenericId<"notes">
    >();
    const foreign = Table.make(() => Schema.Struct({ prefix: Schema.String }))(
      "other",
    );
    expectTypeOf(foreign).not.toExtend<Parameters<typeof writer.table>[0]>();
    expectTypeOf<"notes">().not.toExtend<Parameters<typeof writer.table>[0]>();
    const raw = DatabaseWriter.make(native);
    expectTypeOf(foreign).not.toExtend<Parameters<typeof raw.table>[0]>();
    expectTypeOf(Table._storage).not.toExtend<
      Parameters<typeof writer.table>[0]
    >();
    // @ts-expect-error System tables are read-only even with an untyped native writer.
    DatabaseWriter.make(untyped).table(Table._storage);
    // @ts-expect-error The writer accepts decoded values.
    expectTypeOf(writer.table(notes).insert({ score: "42" })).toBeObject();
    // @ts-expect-error The selected table may be users.
    expectTypeOf(writer.table(selected).insert({ score: 42 })).toBeObject();
    // @ts-expect-error The ID may not belong to the selected table.
    expectTypeOf(writer.table(selected).delete(noteId)).toBeObject();
    expectTypeOf(
      // @ts-expect-error A note ID cannot replace a user.
      writer.table(users).replace(noteId, { name: "Ada" }),
    ).toBeObject();
  };
  expectTypeOf(check).toBeFunction();
});
