import { Assert, Test } from "effect/testing";
import { pipe } from "effect/Function";
import * as String from "effect/String";
import * as SpecModulePath from "@confect/cli/SpecModulePath";
import { ImplModulePath } from "@confect/cli/ImplModulePath";
import { expectTypeOf } from "expect-type";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export default Test.root("SpecModulePath")(function* () {
  for (const input of [
    "notes.spec.ts",
    "groups/notes.spec.ts",
    globalThis.String.raw`groups\notes.spec.ts`,
    "groups.spec.ts/nested/notes.spec.ts",
    globalThis.String.raw`groups\nested/notes.spec.ts`,
    ".hidden.spec.ts",
    "with spaces/$notes.with.dots.spec.ts",
    "日本語/ノート.spec.ts",
  ]) {
    yield* Test.fn(
      `parses and round-trips spec module path ${input} without changing it`,
    )(() => {
      const parsed = Schema.decodeOption(SpecModulePath.SpecModulePath)(input);
      Assert.equals(parsed, Option.some(input));
      Assert.ok(parsed._tag === "Some");
      const impl = SpecModulePath.toImpl(parsed.value);
      Assert.strictEquals(
        impl,
        `${pipe(input, String.slice(0, -".spec.ts".length))}.impl.ts`,
      );
      Assert.strictEquals(Schema.is(ImplModulePath)(impl), true);
      Assert.strictEquals(SpecModulePath.fromImpl(impl), input);
      expectTypeOf(parsed).toExtend<
        Option.Option<SpecModulePath.SpecModulePath>
      >();
      expectTypeOf(impl).toEqualTypeOf<ImplModulePath>();
    });
  }

  for (const input of [
    ".spec.ts",
    globalThis.String.raw`groups\.spec.ts`,
    "notes.impl.ts",
    "notes.spec.tsx",
    "notes.spec.ts/child",
    "notes.spec.ts\n",
    "../notes.spec.ts",
  ]) {
    yield* Test.fn(`rejects a non-spec path ${input}`)(() => {
      Assert.equals(
        Schema.decodeOption(SpecModulePath.SpecModulePath)(input),
        Option.none(),
      );
    });
  }

  yield* Test.fn("requires parsed paths for total sibling conversions")(() => {
    expectTypeOf<string>().not.toExtend<SpecModulePath.SpecModulePath>();
    expectTypeOf<SpecModulePath.SpecModulePath>().toExtend<string>();
    expectTypeOf(SpecModulePath.toImpl).parameters.toEqualTypeOf<
      [SpecModulePath.SpecModulePath]
    >();
    expectTypeOf(SpecModulePath.fromImpl).parameters.toEqualTypeOf<
      [ImplModulePath]
    >();
    expectTypeOf(
      SpecModulePath.fromImpl,
    ).returns.toEqualTypeOf<SpecModulePath.SpecModulePath>();
  });
});
