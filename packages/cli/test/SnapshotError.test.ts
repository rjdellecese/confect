import { Test } from "effect/testing";
import * as SnapshotError from "@confect/cli/SnapshotError";
import * as RuntimeMarker from "./RuntimeMarker";

export default Test.root("SnapshotError")(function* () {
  yield* Test.test(
    "recognizes SnapshotError by its runtime marker across module copies",
  )(function* () {
    const copy =
      yield* RuntimeMarker.reimport<typeof SnapshotError>("SnapshotError");
    yield* RuntimeMarker.verify({
      original: SnapshotError.SnapshotError,
      copy: copy.SnapshotError,
      typeId: "~@confect/cli/SnapshotError/SnapshotError",
      fields: {
        reason: "InvalidShape",
        relativePath: "notes",
        pathSegments: ["notes"],
      },
      wire: {
        _tag: "SnapshotError",
        reason: "InvalidShape",
        relativePath: "notes",
        pathSegments: ["notes"],
      },
    });
  });
});
