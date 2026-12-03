import * as ConvexDirectory from "@confect/cli/ConvexDirectory";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as RuntimeMarker from "./RuntimeMarker";

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/cli/ConvexDirectory"),
      );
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
    }),
);
