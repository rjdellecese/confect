import { Assert, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as DatabaseSchema from "@confect/server/DatabaseSchema";
import * as Table from "@confect/server/Table";
import * as Schema from "effect/Schema";

export default Test.root("DatabaseSchema")(function* () {
  yield* Test.suite("DatabaseSchema")(function* () {
    yield* Test.fn(
      "stores the precise table record without evaluating table schemas",
    )(() => {
      let evaluated = 0;
      const notes = Table.make(() => {
        evaluated++;
        return Schema.Struct({ text: Schema.String });
      })("notes");
      const users = Table.make(() => {
        evaluated++;
        return Schema.Struct({ name: Schema.String });
      })("users");
      const input = { notes, users };
      const schema = DatabaseSchema.make(input);
      Assert.strictEquals(DatabaseSchema.isDatabaseSchema(schema), true);
      Assert.strictEquals(DatabaseSchema.tables(schema), input);
      Assert.strictEquals(evaluated, 0);
      expectTypeOf(DatabaseSchema.tables(schema).notes).toEqualTypeOf<
        typeof notes
      >();
      expectTypeOf<DatabaseSchema.Tables<typeof schema>>().toEqualTypeOf<
        typeof notes | typeof users
      >();
      expectTypeOf<DatabaseSchema.SystemTableNames>().toEqualTypeOf<
        "_storage" | "_scheduled_functions"
      >();
      expectTypeOf<DatabaseSchema.TableNames<typeof schema>>().toEqualTypeOf<
        "notes" | "users"
      >();
      expectTypeOf<DatabaseSchema.AllTableNames<typeof schema>>().toEqualTypeOf<
        "notes" | "users" | "_storage" | "_scheduled_functions"
      >();
      expectTypeOf<
        DatabaseSchema.TableWithName<typeof schema, "notes">
      >().toEqualTypeOf<typeof notes>();
      expectTypeOf<"~Tables">().not.toExtend<keyof typeof schema>();
    });

    yield* Test.fn("represents an empty schema with no table members")(() => {
      const schema = DatabaseSchema.make({});
      Assert.equals(DatabaseSchema.tables(schema), {});
      expectTypeOf<DatabaseSchema.Tables<typeof schema>>().toBeNever();
      expectTypeOf<DatabaseSchema.TableNames<typeof schema>>().toBeNever();
      expectTypeOf<DatabaseSchema.AllTableNames<typeof schema>>().toEqualTypeOf<
        "_storage" | "_scheduled_functions"
      >();
    });
  });
});
