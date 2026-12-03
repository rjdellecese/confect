import type { Convex } from "@confect/alchemy";
import type * as Code from "@confect/alchemy/Code";
import * as CodeModule from "../src/Code";
import * as RuntimeMarker from "./RuntimeMarker";
import { expectTypeOf, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

it("accepts reusable preparation commands from either public entry point", () => {
  const prepare = {
    command: "node",
    args: ["scripts/generate.mjs"],
  } as const satisfies Convex.PrepareCommand;
  expectTypeOf<Convex.PrepareCommand>().toEqualTypeOf<Code.PrepareCommand>();
  expectTypeOf(prepare).toExtend<NonNullable<Code.CodeProps["prepare"]>>();
});

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(() => import("../src/Code"));
      yield* RuntimeMarker.verify({
        original: CodeModule.CommandFailure,
        copy: copy.CommandFailure,
        typeId: "~@confect/alchemy/Code/CommandFailure",
        fields: { phase: "deploy", exitStatus: 1 },
        wire: {
          _tag: "CommandFailure",
          phase: "deploy",
          exitStatus: 1,
        },
      });
    }),
);
