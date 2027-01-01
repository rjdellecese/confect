import { Assert, Test } from "effect/testing";
import { ImplModulePath } from "@confect/cli/ImplModulePath";
import { expectTypeOf } from "expect-type";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export default Test.root("ImplModulePath")(function* () {
  for (const input of [
    "notes.impl.ts",
    "groups/notes.impl.ts",
    String.raw`groups\notes.impl.ts`,
    "groups.impl.ts/nested/notes.impl.ts",
    String.raw`groups\nested/notes.impl.ts`,
    ".hidden.impl.ts",
    "with spaces/$notes.with.dots.impl.ts",
    "日本語/ノート.impl.ts",
  ]) {
    yield* Test.fn(
      `parses implementation module path ${input} without changing it`,
    )(() => {
      const parsed = Schema.decodeOption(ImplModulePath)(input);
      Assert.equals(parsed, Option.some(input));
      expectTypeOf(parsed).toEqualTypeOf<Option.Option<ImplModulePath>>();
    });
  }

  for (const input of [
    ".impl.ts",
    String.raw`groups\.impl.ts`,
    "notes.spec.ts",
    "notes.impl.tsx",
    "notes.impl.ts/child",
    "notes.impl.ts\n",
    "../notes.impl.ts",
  ]) {
    yield* Test.fn(`rejects a non-implementation path ${input}`)(() => {
      Assert.equals(Schema.decodeOption(ImplModulePath)(input), Option.none());
    });
  }

  yield* Test.fn(
    "does not accept an unparsed string as an implementation path",
  )(() => {
    expectTypeOf<string>().not.toExtend<ImplModulePath>();
    expectTypeOf<ImplModulePath>().toExtend<string>();
  });
});
