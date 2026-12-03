import * as ConfectDirectory from "@confect/cli/ConfectDirectory";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as RuntimeMarker from "./RuntimeMarker";

it.effect(
  "recognizes ConfectDirectoryNotFoundError by its runtime marker across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/cli/ConfectDirectory"),
      );
      yield* RuntimeMarker.verify({
        original: ConfectDirectory.ConfectDirectoryNotFoundError,
        copy: copy.ConfectDirectoryNotFoundError,
        typeId: "~@confect/cli/ConfectDirectory/ConfectDirectoryNotFoundError",
        fields: {},
        wire: { _tag: "ConfectDirectoryNotFoundError" },
      });
    }),
);
