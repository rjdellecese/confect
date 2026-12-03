import * as EnvironmentVariable from "../src/EnvironmentVariable";
import * as RuntimeMarker from "./RuntimeMarker";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("../src/EnvironmentVariable"),
      );
      yield* RuntimeMarker.verify({
        original: EnvironmentVariable.EnvironmentVariableNameChange,
        copy: copy.EnvironmentVariableNameChange,
        typeId:
          "~@confect/alchemy/EnvironmentVariable/EnvironmentVariableNameChange",
        fields: { variableName: "A", requestedName: "B" },
        wire: {
          _tag: "EnvironmentVariableNameChange",
          variableName: "A",
          requestedName: "B",
        },
      });
    }),
);
