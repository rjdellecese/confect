import * as Formatter from "effect/Formatter";
import { Assert, Test } from "effect/testing";
import {
  RelativeModulePath,
  withSuffix,
} from "@confect/cli/RelativeModulePath";
import { expectTypeOf } from "expect-type";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export default Test.root("RelativeModulePath")(function* () {
  for (const input of [
    "notes.ts",
    "groups/notes.spec.ts",
    String.raw`groups\notes.impl.ts`,
    ".hidden",
    "with spaces/$notes.with.dots.ts",
    "日本語/ノート.ts",
  ]) {
    yield* Test.fn(`parses relative path ${input} without changing it`)(() => {
      const parsed = Schema.decodeOption(RelativeModulePath)(input);
      Assert.equals(parsed, Option.some(input));
      expectTypeOf(parsed).toEqualTypeOf<Option.Option<RelativeModulePath>>();
    });
  }

  for (const input of [
    "",
    ".",
    "..",
    "./notes.ts",
    "groups/../notes.ts",
    String.raw`groups\.\notes.ts`,
    "groups//notes.ts",
    String.raw`groups\\notes.ts`,
    "/notes.ts",
    String.raw`\notes.ts`,
    "C:notes.ts",
    String.raw`C:\notes.ts`,
    "notes\0.ts",
    "../notes.ts",
    String.raw`\\server\notes.ts`,
    undefined,
    null,
    42,
    {},
  ]) {
    yield* Test.fn(
      `rejects malformed relative path ${typeof input === "string" ? input : Formatter.format(input)}`,
    )(() => {
      Assert.equals(
        Schema.decodeUnknownOption(RelativeModulePath)(input),
        Option.none(),
      );
    });
  }

  yield* Test.fn("refines relative paths by suffix and nonempty filename stem")(
    () => {
      const SpecPath = withSuffix(".spec.ts");
      Assert.equals(
        Schema.decodeOption(SpecPath)("groups/notes.spec.ts"),
        Option.some("groups/notes.spec.ts"),
      );
      Assert.equals(
        Schema.decodeOption(SpecPath)("groups/.spec.ts"),
        Option.none(),
      );
      Assert.equals(
        Schema.decodeOption(SpecPath)("notes.impl.ts"),
        Option.none(),
      );
      Assert.equals(
        Schema.decodeOption(SpecPath)("../notes.spec.ts"),
        Option.none(),
      );
      expectTypeOf<string>().not.toExtend<RelativeModulePath>();
    },
  );
});
