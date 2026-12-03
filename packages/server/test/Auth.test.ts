import * as Auth from "@confect/server/Auth";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as RuntimeMarker from "./RuntimeMarker";

it.effect(
  "recognizes NoUserIdentityFoundError by its runtime marker across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/server/Auth"),
      );
      yield* RuntimeMarker.verify({
        original: Auth.NoUserIdentityFoundError,
        copy: copy.NoUserIdentityFoundError,
        typeId: "~@confect/server/Auth/NoUserIdentityFoundError",
        fields: {},
        wire: { _tag: "NoUserIdentityFoundError" },
      });
    }),
);
