import * as Recovery from "../src/internal/Recovery";
import * as RuntimeMarker from "./RuntimeMarker";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("../src/internal/Recovery"),
      );
      yield* RuntimeMarker.verify({
        original: Recovery.RecoveryUnavailable,
        copy: copy.RecoveryUnavailable,
        typeId: "~@confect/alchemy/internal/Recovery/RecoveryUnavailable",
        fields: { reason: "not current" },
        wire: { _tag: "RecoveryUnavailable", reason: "not current" },
      });
    }),
);
