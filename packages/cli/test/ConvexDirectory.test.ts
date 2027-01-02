import { Test } from "effect/testing";
import * as ConvexDirectory from "@confect/cli/ConvexDirectory";
import * as RuntimeMarker from "./RuntimeMarker";

export default Test.root("ConvexDirectory")(function* () {
  yield* Test.test(
    "recognizes its errors by their runtime markers across module copies",
  )(function* () {
    const copy =
      yield* RuntimeMarker.reimport<typeof ConvexDirectory>("ConvexDirectory");
    yield* RuntimeMarker.verify({
      original: ConvexDirectory.ConvexDirectoryNotFoundError,
      copy: copy.ConvexDirectoryNotFoundError,
      typeId: "~@confect/cli/ConvexDirectory/ConvexDirectoryNotFoundError",
      fields: {},
      wire: { _tag: "ConvexDirectoryNotFoundError" },
    });
    yield* RuntimeMarker.verify({
      original: ConvexDirectory.InvalidConvexJsonError,
      copy: copy.InvalidConvexJsonError,
      typeId: "~@confect/cli/ConvexDirectory/InvalidConvexJsonError",
      fields: { cause: "Unexpected token" },
      wire: { _tag: "InvalidConvexJsonError", cause: "Unexpected token" },
    });
  });
});
