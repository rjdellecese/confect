import { Test } from "effect/testing";
import * as BlobNotFoundError from "@confect/server/BlobNotFoundError";
import * as RuntimeMarker from "./RuntimeMarker";

export default Test.root("BlobNotFoundError")(function* () {
  yield* Test.test(
    "recognizes BlobNotFoundError by its runtime marker across module copies",
  )(function* () {
    const copy =
      yield* RuntimeMarker.reimport<typeof BlobNotFoundError>(
        "BlobNotFoundError",
      );
    yield* RuntimeMarker.verify({
      original: BlobNotFoundError.BlobNotFoundError,
      copy: copy.BlobNotFoundError,
      typeId: "~@confect/server/BlobNotFoundError/BlobNotFoundError",
      fields: { id: "storage-id" },
      wire: { _tag: "BlobNotFoundError", id: "storage-id" },
    });
  });
});
