import type { GenericId as ScopedId } from "@confect/core/GenericId";
import * as IdScope from "@confect/core/IdScope";
import * as DatabaseReader from "@confect/server/DatabaseReader";
import * as DatabaseSchema from "@confect/server/DatabaseSchema";
import type * as DataModel from "@confect/server/DataModel";
import type * as Document from "@confect/server/Document";
import type * as QueryStreamKeyLabels from "@confect/server/QueryStreamKeyLabels";
import * as Table from "@confect/server/Table";
import { expect, expectTypeOf, it } from "@effect/vitest";
import type { GenericDatabaseReader } from "convex/server";
import { GenericId } from "@confect/core/GenericId";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import type * as Types from "effect/Types";
import { vi } from "vitest";

const notes = Table.make(() =>
  Schema.Struct({ score: Schema.FiniteFromString }),
).index("by_score", ["score"])("notes");
const users = Table.make(() => Schema.Struct({ name: Schema.String }))("users");
const schema = DatabaseSchema.make({ notes, users });
type Model = DataModel.ToConvexDataModel<
  DataModel.FromDatabaseSchema<typeof schema>
>;
type NativeReader = GenericDatabaseReader<Model>;
const unexpectedQuery = (): never => {
  throw new Error("Unexpected table scan");
};
const noteId = GenericId("notes").make("note");

it.effect("reads through the selected handle's codec and native receiver", () =>
  Effect.gen(function* () {
    const storageId = GenericId("_storage").make("storage");
    const stored = {
      _id: storageId,
      _creationTime: 2,
      sha256: "hash",
      size: 16,
    };
    const native = {
      get: vi
        .fn<NativeReader["get"]>()
        .mockResolvedValue({ _id: noteId, _creationTime: 1, score: "42" }),
      query: unexpectedQuery,
      normalizeId: () => null,
      system: {
        query: unexpectedQuery,
        normalizeId: () => null,
        get: vi.fn<NativeReader["system"]["get"]>().mockResolvedValue(stored),
      },
    };
    const reader = DatabaseReader.make<Model>(native);
    const app = yield* reader.table(notes).get(noteId);
    expectTypeOf(app.score).toEqualTypeOf<number>();
    expect(app.score).toBe(42);
    const storage = yield* reader.table(Table._storage).get(storageId);
    expect(storage).toEqual(stored);
    expect(native.get).toHaveBeenCalledExactlyOnceWith(noteId);
    expect(native.get.mock.contexts[0]).toBe(native);
    expect(native.system.get).toHaveBeenCalledExactlyOnceWith(storageId);
    expect(native.system.get.mock.contexts[0]).toBe(native.system);
  }),
);

it("infers named documents, indexes and IDs only for app and system handles", () => {
  interface NoteDoc {
    readonly _id: GenericId<"notes">;
    readonly _creationTime: number;
    readonly score: 42;
  }
  const check = (
    reader: DatabaseReader.DatabaseReaderService<
      typeof schema,
      { notes: NoteDoc }
    >,
    native: NativeReader,
    selected: typeof notes | typeof users,
  ) => {
    const read = reader
      .table(notes)
      .index("by_score", (q) => q.eq("score", "42"))
      .collect();
    expectTypeOf<Effect.Success<typeof read>>().toEqualTypeOf<
      ReadonlyArray<NoteDoc>
    >();
    expectTypeOf(
      reader.table(Table._scheduled_functions).index("by_creation_time"),
    ).toBeObject();
    const foreign = Table.make(() => Schema.Struct({ field: Schema.String }))(
      "other",
    );
    expectTypeOf(foreign).not.toExtend<Parameters<typeof reader.table>[0]>();
    const incompatible = Table.make(() =>
      Schema.Struct({ field: Schema.String }),
    )("notes");
    expectTypeOf(incompatible).not.toExtend<
      Parameters<typeof reader.table>[0]
    >();
    expectTypeOf<"notes">().not.toExtend<Parameters<typeof reader.table>[0]>();
    const raw = DatabaseReader.make(native);
    expectTypeOf(foreign).not.toExtend<Parameters<typeof raw.table>[0]>();
    // @ts-expect-error The users table has no score index.
    reader.table(users).index("by_score");
    // @ts-expect-error The selected table may be users.
    expectTypeOf(reader.table(selected).get(noteId)).toBeObject();
    if (selected.tableName === "notes") {
      const note = reader.table(selected).get(noteId);
      expectTypeOf<Effect.Success<typeof note>>().toEqualTypeOf<NoteDoc>();
    }
    // @ts-expect-error A note ID is not a user ID.
    expectTypeOf(reader.table(users).get(noteId)).toBeObject();
  };
  expectTypeOf(check).toBeFunction();
});

const byRank = <Range>(q: { eq(field: "rank", value: number): Range }) =>
  q.eq("rank", 1);

it("reads scoped system handles without accepting another namespace's handle or ID", () => {
  const scope = IdScope.component("notes");
  const sibling = IdScope.component("other");
  const component = DatabaseSchema.make({}, { kind: "component", scope });
  const app = DatabaseSchema.make({});
  expectTypeOf<DatabaseReader.DatabaseReader<typeof app>>().not.toExtend<
    DatabaseReader.DatabaseReader<typeof component>
  >();
  expectTypeOf<
    DatabaseReader.DatabaseReader<DatabaseSchema.AnyWithProps>
  >().not.toExtend<DatabaseReader.DatabaseReader<typeof component>>();
  const { _storage, _scheduled_functions } = Table.systemTablesForScope(scope);
  const check = (
    reader: DatabaseReader.DatabaseReaderService<typeof component>,
    native: GenericDatabaseReader<Record<never, never>>,
    storageId: ScopedId<"_storage", typeof scope>,
    scheduledId: ScopedId<"_scheduled_functions", typeof scope>,
    appStorageId: GenericId<"_storage">,
  ) => {
    const stored = reader.table(_storage).get(storageId);
    expectTypeOf<Effect.Success<typeof stored>["_id"]>().toEqualTypeOf<
      typeof storageId
    >();
    const scheduled = reader.table(_scheduled_functions).get(scheduledId);
    expectTypeOf<Effect.Success<typeof scheduled>["_id"]>().toEqualTypeOf<
      typeof scheduledId
    >();
    expectTypeOf(Table._storage).not.toExtend<
      Parameters<typeof reader.table>[0]
    >();
    expectTypeOf(Table.systemTablesForScope(sibling)._storage).not.toExtend<
      Parameters<typeof reader.table>[0]
    >();
    // @ts-expect-error An app storage ID does not identify a component file.
    expectTypeOf(reader.table(_storage).get(appStorageId)).toBeObject();
    const scoped = DatabaseReader.make(native, scope);
    expectTypeOf(scoped.table(_storage).get(storageId)).toEqualTypeOf<
      typeof stored
    >();
    // @ts-expect-error A native adapter defaults to the app namespace.
    DatabaseReader.make(native).table(_storage);
    // @ts-expect-error A component layer must supply its scope, even without application tables.
    DatabaseReader.layer<typeof component>(native);
  };
  expectTypeOf(check).toBeFunction();
});

it("reads a shared index without losing the document union or stream layout", () => {
  const members = Table.make(() =>
    Schema.Struct({ name: Schema.String, age: Schema.Finite }),
  )
    .index("shared", ["name"])
    .index("by_value", ["age"])("members");
  const teams = Table.make(() =>
    Schema.Struct({ name: Schema.String, rank: Schema.Finite }),
  )
    .index("shared", ["name"])
    .index("by_value", ["rank"])
    .index("by_rank", ["rank"])("teams");
  const app = DatabaseSchema.make({ members, teams });
  interface NamedMember extends Omit<typeof members.Doc.Type, "name"> {
    readonly name: "named member";
  }
  type MatchedDoc = NamedMember | Document.Document<typeof app, "teams">;
  const check = (
    reader: DatabaseReader.DatabaseReaderService<
      typeof app,
      { members: NamedMember }
    >,
    selected: typeof members | typeof teams,
  ) => {
    const table = reader.table(selected);
    const docs = table.index("by_creation_time").collect();
    expectTypeOf<Effect.Success<typeof docs>>().toEqualTypeOf<
      ReadonlyArray<MatchedDoc>
    >();
    expectTypeOf(table.index("by_value", "desc").first()).toBeObject();
    const shared = table.stream("shared", "desc");
    expectTypeOf<Stream.Success<typeof shared>>().toEqualTypeOf<MatchedDoc>();
    expectTypeOf(shared.orderDirection).toEqualTypeOf<"desc">();
    expectTypeOf<
      Types.Invariant.Type<(typeof shared)["~labels"]>
    >().toEqualTypeOf<
      QueryStreamKeyLabels.QueryStreamKeyLabels<
        readonly ["name", "_creationTime"]
      >
    >();
    const creation = table.stream("by_creation_time");
    expectTypeOf(creation.orderDirection).toEqualTypeOf<"asc">();
    // @ts-expect-error The runtime table may have a different stream key layout.
    expectTypeOf(table.stream("by_value")).toBeObject();
    // @ts-expect-error Only teams has this index.
    table.index("by_rank");
    const teamsReader = reader.table(teams);
    expectTypeOf(teamsReader.index("by_value", byRank)).toBeObject();
    expectTypeOf(teamsReader.stream("by_value", byRank)).toBeObject();
    // @ts-expect-error A range for one table cannot be used for both.
    table.index("by_value", byRank);
    // @ts-expect-error A range for one table cannot be used for both.
    expectTypeOf(table.stream("by_value", byRank)).toBeObject();
  };
  expectTypeOf(check).toBeFunction();
});

it("does not expose indexes from a different app's structurally compatible handle", () => {
  const otherUsers = Table.make(() => Schema.Struct({ name: Schema.String }))
    .index("by_name", ["name"])
    .searchIndex("text", { searchField: "name" })("users");
  const check = (
    reader: DatabaseReader.DatabaseReaderService<typeof schema>,
    native: NativeReader,
  ) => {
    const table = reader.table(otherUsers);
    expectTypeOf(table.index("by_creation_time")).toBeObject();
    // @ts-expect-error The deployed users table has no by_name index.
    table.index("by_name");
    // @ts-expect-error The deployed users table has no text search index.
    table.search("text", (q) => q.search("name", "Ada"));
    // @ts-expect-error The handle declares indexes missing from the native model.
    DatabaseReader.make(native).table(otherUsers);
  };
  expectTypeOf(check).toBeFunction();
});
