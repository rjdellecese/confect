import { Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import type * as DataModel from "@confect/server/DataModel";
import * as DatabaseSchema from "@confect/server/DatabaseSchema";
import * as Table from "@confect/server/Table";
import * as Schema from "effect/Schema";

export default Test.root("DataModel")(function* () {
  yield* Test.fn(
    "derives the same data model from a schema record and its table union",
  )(() => {
    const notes = Table.make(() => Schema.Struct({ text: Schema.String }))(
      "notes",
    );
    const users = Table.make(() => Schema.Struct({ name: Schema.String }))(
      "users",
    );
    const schema = DatabaseSchema.make({ notes, users });
    type FromDatabaseSchema = DataModel.FromDatabaseSchema<typeof schema>;
    type FromTables = DataModel.FromTables<typeof notes | typeof users>;
    expectTypeOf<DataModel.Tables<FromDatabaseSchema>>().toEqualTypeOf<
      typeof notes | typeof users
    >();
    expectTypeOf<DataModel.Tables<FromTables>>().toEqualTypeOf<
      DataModel.Tables<FromDatabaseSchema>
    >();
    expectTypeOf<
      keyof DataModel.ToConvexDataModel<FromDatabaseSchema>
    >().toEqualTypeOf<"notes" | "users">();
    expectTypeOf<
      DataModel.ToConvexDataModel<FromDatabaseSchema>
    >().toEqualTypeOf<DataModel.ToConvexDataModel<FromTables>>();
    expectTypeOf<
      DataModel.DocumentWithName<FromDatabaseSchema, "notes">["text"]
    >().toEqualTypeOf<string>();
    expectTypeOf<"~Tables">().not.toExtend<keyof FromDatabaseSchema>();
  });

  yield* Test.fn(
    "distinguishes decoded table documents from native Convex documents",
  )(() => {
    const scores = Table.make(() =>
      Schema.Struct({ score: Schema.FiniteFromString }),
    )("scores");
    type Model = DataModel.FromTables<typeof scores>;

    expectTypeOf<
      DataModel.TableInfoWithName<Model, "scores">["document"]["score"]
    >().toEqualTypeOf<number>();
    expectTypeOf<
      DataModel.ConvexTableInfoWithName<Model, "scores">["document"]["score"]
    >().toEqualTypeOf<string>();
    expectTypeOf<
      DataModel.ToConvexDataModel<Model>["scores"]["document"]["score"]
    >().toEqualTypeOf<string>();
  });

  yield* Test.fn("derives no tables from an empty record")(() => {
    type Empty = DataModel.DataModel<Record<never, never>>;
    expectTypeOf<DataModel.Tables<Empty>>().toBeNever();
    expectTypeOf<keyof DataModel.ToConvexDataModel<Empty>>().toBeNever();
  });
});
