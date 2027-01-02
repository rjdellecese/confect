import { Test } from "effect/testing";
import * as ConfectDirectory from "@confect/cli/ConfectDirectory";
import * as RuntimeMarker from "./RuntimeMarker";

export default Test.root("ConfectDirectory")(function* () {
  yield* Test.test(
    "recognizes ConfectDirectoryNotFoundError by its runtime marker across module copies",
  )(function* () {
    const copy =
      yield* RuntimeMarker.reimport<typeof ConfectDirectory>(
        "ConfectDirectory",
      );
    yield* RuntimeMarker.verify({
      original: ConfectDirectory.ConfectDirectoryNotFoundError,
      copy: copy.ConfectDirectoryNotFoundError,
      typeId: "~@confect/cli/ConfectDirectory/ConfectDirectoryNotFoundError",
      fields: {},
      wire: { _tag: "ConfectDirectoryNotFoundError" },
    });
  });
});
