import { Test } from "effect/testing";
import * as BuildError from "@confect/cli/BuildError";
import * as RuntimeMarker from "./RuntimeMarker";

export default Test.root("BuildError")(function* () {
  yield* Test.test(
    "recognizes its errors by their runtime markers across module copies",
  )(function* () {
    const copy = yield* RuntimeMarker.reimport<typeof BuildError>("BuildError");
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
  });
});
