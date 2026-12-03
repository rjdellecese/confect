import * as SnapshotError from "@confect/cli/SnapshotError";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as RuntimeMarker from "./RuntimeMarker";

it.effect(
  "recognizes SnapshotError by its runtime marker across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/cli/SnapshotError"),
      );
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
    }),
);
