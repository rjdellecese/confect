import * as BuildError from "@confect/cli/BuildError";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as RuntimeMarker from "./RuntimeMarker";

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/cli/BuildError"),
      );
      yield* RuntimeMarker.verify({
        original: BuildError.BundleFailedError,
        copy: copy.BundleFailedError,
        typeId: "~@confect/cli/BuildError/BundleFailedError",
        fields: { file: "notes.spec.ts", errors: [{ text: "boom" }] },
        wire: {
          _tag: "BundleFailedError",
          file: "notes.spec.ts",
          errors: [{ text: "boom" }],
        },
      });
      yield* RuntimeMarker.verify({
        original: BuildError.ImportFailedError,
        copy: copy.ImportFailedError,
        typeId: "~@confect/cli/BuildError/ImportFailedError",
        fields: { file: "notes.spec.ts", cause: "boom" },
        wire: {
          _tag: "ImportFailedError",
          file: "notes.spec.ts",
          cause: "boom",
        },
      });
      yield* RuntimeMarker.verify({
        original: BuildError.BundlerError,
        copy: copy.BundlerError,
        typeId: "~@confect/cli/BuildError/BundlerError",
        fields: { cause: "boom" },
        wire: { _tag: "BundlerError", cause: "boom" },
      });
      yield* RuntimeMarker.verify({
        original: BuildError.BatchEntryError,
        copy: copy.BatchEntryError,
        typeId: "~@confect/cli/BuildError/BatchEntryError",
        fields: {
          entry: "/app/confect/notes.impl.ts",
          error: BuildError.BundlerError.make({ cause: "boom" }),
        },
        wire: {
          _tag: "BatchEntryError",
          entry: "/app/confect/notes.impl.ts",
          error: { _tag: "BundlerError", cause: "boom" },
        },
      });
    }),
);

it.effect.each([
  { entry: "/app/confect/notes.impl.ts", file: "notes.impl.ts" },
  {
    entry: "/app/confect/unlisted.impl.ts",
    file: "/app/confect/unlisted.impl.ts",
  },
])("reports the entry a shared build ended on as $file", ({ entry, file }) =>
  Effect.gen(function* () {
    const failure = yield* Effect.fail(
      BuildError.BatchEntryError.make({
        entry,
        error: BuildError.BundlerError.make({
          cause: { errors: [{ text: "boom" }] },
        }),
      }),
    ).pipe(
      BuildError.mapBatchEntryError([
        ["/app/confect/notes.spec.ts", "notes.spec.ts"],
        ["/app/confect/notes.impl.ts", "notes.impl.ts"],
      ]),
      Effect.flip,
    );
    expect(failure).toMatchObject({
      _tag: "BundleFailedError",
      file,
      errors: [{ text: "boom" }],
    });
  }),
);
