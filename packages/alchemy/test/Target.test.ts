import * as Target from "../src/Target";
import * as RuntimeMarker from "./RuntimeMarker";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(() => import("../src/Target"));
      yield* RuntimeMarker.verify({
        original: Target.InvalidTarget,
        copy: copy.InvalidTarget,
        typeId: "~@confect/alchemy/Target/InvalidTarget",
        fields: { field: "url", reason: "not a Convex cloud origin" },
        wire: {
          _tag: "InvalidTarget",
          field: "url",
          reason: "not a Convex cloud origin",
        },
      });
    }),
);

it("names the rejected field and the failed check in its message", () => {
  expect(
    Target.InvalidTarget.make({ field: "deployKey", reason: "empty" }).message,
  ).toBe("Invalid Convex deployKey: the value is empty.");
  expect(
    Target.InvalidTarget.make({
      field: "url",
      reason: "not a Convex cloud origin",
    }).message,
  ).toBe(
    "Invalid Convex url: use the deployment's Convex cloud URL, such as https://happy-otter-123.convex.cloud.",
  );
});
