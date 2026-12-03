import * as Errors from "../src/Errors";
import * as RuntimeMarker from "./RuntimeMarker";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(() => import("../src/Errors"));
      yield* RuntimeMarker.verify({
        original: Errors.AdoptionRequired,
        copy: copy.AdoptionRequired,
        typeId: "~@confect/alchemy/Errors/AdoptionRequired",
        fields: { resource: "Convex.Project", existingName: "notes" },
        wire: {
          _tag: "AdoptionRequired",
          resource: "Convex.Project",
          existingName: "notes",
        },
      });
      yield* RuntimeMarker.verify({
        original: Errors.InvalidTarget,
        copy: copy.InvalidTarget,
        typeId: "~@confect/alchemy/Errors/InvalidTarget",
        fields: { field: "url" },
        wire: {
          _tag: "InvalidTarget",
          field: "url",
        },
      });
      yield* RuntimeMarker.verify({
        original: Errors.RecoveryUnavailable,
        copy: copy.RecoveryUnavailable,
        typeId: "~@confect/alchemy/Errors/RecoveryUnavailable",
        fields: { reason: "not current" },
        wire: {
          _tag: "RecoveryUnavailable",
          reason: "not current",
        },
      });
    }),
);
