import * as Target from "../src/internal/Target";
import * as RuntimeMarker from "./RuntimeMarker";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("../src/internal/Target"),
      );
      yield* RuntimeMarker.verify({
        original: Target.InvalidTarget,
        copy: copy.InvalidTarget,
        typeId: "~@confect/alchemy/internal/Target/InvalidTarget",
        fields: { field: "url" },
        wire: { _tag: "InvalidTarget", field: "url" },
      });
    }),
);
