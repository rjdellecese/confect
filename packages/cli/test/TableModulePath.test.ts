import { Assert, Test } from "effect/testing";
import { TableModulePath } from "@confect/cli/TableModulePath";
import { expectTypeOf } from "expect-type";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export default Test.root("TableModulePath")(function* () {
  for (const input of [
    "tables/notes.ts",
    String.raw`tables\notes.ts`,
    "tables/groups/notes.ts",
    String.raw`tables\groups\notes.ts`,
    String.raw`tables/groups\notes.ts`,
    "tables/notes.spec.ts",
    "tables/notes.impl.ts",
    "tables/.hidden.ts",
    "tables/with spaces/$notes.with.dots.ts",
    "tables/日本語/ノート.ts",
  ]) {
    yield* Test.fn(`parses table module path ${input} without changing it`)(
      () => {
        const parsed = Schema.decodeOption(TableModulePath)(input);
        Assert.equals(parsed, Option.some(input));
        expectTypeOf(parsed).toEqualTypeOf<Option.Option<TableModulePath>>();
      },
    );
  }

  for (const input of [
    "tables/.ts",
    String.raw`tables\groups\.ts`,
    "notes.ts",
    "tables.ts",
    "other/tables/notes.ts",
    "tables/notes.tsx",
    "tables/notes.ts/child",
    "tables/notes.ts\n",
    "tables/../notes.ts",
  ]) {
    yield* Test.fn(`rejects a non-table path ${input}`)(() => {
      Assert.equals(Schema.decodeOption(TableModulePath)(input), Option.none());
    });
  }

  yield* Test.fn("does not accept an unparsed string as a table path")(() => {
    expectTypeOf<string>().not.toExtend<TableModulePath>();
    expectTypeOf<TableModulePath>().toExtend<string>();
  });
});
