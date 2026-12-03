import * as BlobNotFoundError from "@confect/server/BlobNotFoundError";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as RuntimeMarker from "./RuntimeMarker";

it.effect(
  "recognizes BlobNotFoundError by its runtime marker across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/server/BlobNotFoundError"),
      );
      yield* RuntimeMarker.verify({
        original: BlobNotFoundError.BlobNotFoundError,
        copy: copy.BlobNotFoundError,
        typeId: "~@confect/server/BlobNotFoundError/BlobNotFoundError",
        fields: { id: "storage-id" },
        wire: { _tag: "BlobNotFoundError", id: "storage-id" },
      });
    }),
);
