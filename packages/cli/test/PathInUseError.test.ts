import * as PathInUseError from "@confect/cli/PathInUseError";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as RuntimeMarker from "./RuntimeMarker";

it.effect(
  "recognizes PathInUseError by its runtime marker across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/cli/PathInUseError"),
      );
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
    }),
);
