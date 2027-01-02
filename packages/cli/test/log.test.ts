import { Assert, Test } from "effect/testing";
import { stripVTControlCharacters } from "node:util";
import { BundleFailedError } from "@confect/cli/BuildError";
import { renderBuildError } from "@confect/cli/log";
import { pipe } from "effect/Function";
import * as String from "effect/String";

export default Test.root("log")(function* () {
  yield* Test.fn(
    "formats partial esbuild diagnostics without altering the original plugin payload",
  )(() => {
    const errors = [
      {
        text: "Invalid export",
        pluginName: undefined,
        location: { file: "config.ts", line: 3 },
        notes: [{ text: "Declared here" }],
        detail: new Error("hidden plugin detail"),
      },
    ];
    const error = BundleFailedError.make({ file: "config.ts", errors });
    const rendered = renderBuildError(error);
    Assert.includes(rendered, "Invalid export");
    Assert.includes(rendered, "Declared here");
    Assert.notIncludes(rendered, "hidden plugin detail");
    Assert.strictEquals(error.errors[0], errors[0]);
    Assert.equals(errors[0]?.location, { file: "config.ts", line: 3 });
  });

  yield* Test.fn(
    "ignores enumerable symbol metadata on messages, notes, and locations",
  )(() => {
    const metadata = Symbol("plugin metadata");
    const withMetadata = <A extends object>(fields: A) => ({
      ...fields,
      get [metadata]() {
        throw new Error("Unexpected metadata read");
      },
    });
    const location = withMetadata({ file: "config.ts", line: 3 });
    const note = withMetadata({ text: "Declared here", location });
    const message = withMetadata({
      text: "Invalid export",
      notes: [note],
      location,
    });

    const rendered = renderBuildError(
      BundleFailedError.make({ file: "config.ts", errors: [message] }),
    );

    Assert.includes(rendered, "Invalid export");
    Assert.includes(rendered, "Declared here");
    Assert.includes(rendered, "config.ts:3");
    for (const value of [message, note, location]) {
      Assert.strictEquals(metadata in value, true);
    }
  });

  for (const [field, message] of [
    ["text", { text: 1 }],
    ["note location", { notes: [{ location: { line: "3" } }] }],
    ["message option", { text: "message", invalidOption: true }],
    ["note option", { notes: [{ invalidOption: true }] }],
    ["location option", { location: { invalidOption: true } }],
  ] as const) {
    yield* Test.fn(
      `reports malformed esbuild diagnostics without printing arbitrary plugin details (${field})`,
    )(() => {
      const error = BundleFailedError.make({
        file: "config.ts",
        errors: [{ ...message, detail: "hidden plugin detail" }],
      });
      const rendered = renderBuildError(error);
      Assert.includes(rendered, "malformed esbuild diagnostics");
      Assert.includes(rendered, "config.ts");
      Assert.notIncludes(rendered, "hidden plugin detail");
    });
  }

  for (const { name, message, header } of [
    {
      name: "a located diagnostic",
      message: {
        text: "Unexpected end of file",
        location: { file: "lib/shared.ts", line: 2, column: 22 },
      },
      header: "✘ Build errors",
    },
    {
      name: "a diagnostic without a location",
      message: { text: "Cannot read file", location: null },
      header: "✘ Build errors while building notes.impl.ts",
    },
  ]) {
    yield* Test.fn(`names the file being built in the header only for ${name}`)(
      () => {
        const lines = pipe(
          BundleFailedError.make({ file: "notes.impl.ts", errors: [message] }),
          renderBuildError,
          stripVTControlCharacters,
          String.split("\n"),
        );
        Assert.strictEquals(lines[0], header);
      },
    );
  }
});
