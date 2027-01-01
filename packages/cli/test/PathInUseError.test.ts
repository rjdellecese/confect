import { Test } from "effect/testing";
import * as PathInUseError from "@confect/cli/PathInUseError";
import * as RuntimeMarker from "./RuntimeMarker";

export default Test.root("PathInUseError")(function* () {
  yield* Test.test(
    "recognizes PathInUseError by its runtime marker across module copies",
  )(function* () {
    const copy =
      yield* RuntimeMarker.reimport<typeof PathInUseError>("PathInUseError");
    yield* RuntimeMarker.verify({
      original: PathInUseError.PathInUseError,
      copy: copy.PathInUseError,
      typeId: "~@confect/cli/PathInUseError/PathInUseError",
      fields: {
        path: "confect/_generated/tables/notes.ts",
        cause: "EBUSY",
      },
      wire: {
        _tag: "PathInUseError",
        path: "confect/_generated/tables/notes.ts",
        cause: "EBUSY",
      },
    });
  });
});
