import * as PlatformClients from "../src/internal/PlatformClients";
import * as RuntimeMarker from "./RuntimeMarker";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("../src/internal/PlatformClients"),
      );
      yield* RuntimeMarker.verify({
        original: PlatformClients.ConvexApiError,
        copy: copy.ConvexApiError,
        typeId: "~@confect/alchemy/internal/PlatformClients/ConvexApiError",
        fields: { operation: "getProject", status: 500, code: "HttpError" },
        wire: {
          _tag: "ConvexApiError",
          operation: "getProject",
          status: 500,
          code: "HttpError",
        },
      });
      yield* RuntimeMarker.verify({
        original: PlatformClients.ConvexNotFound,
        copy: copy.ConvexNotFound,
        typeId: "~@confect/alchemy/internal/PlatformClients/ConvexNotFound",
        fields: { operation: "getProject", status: 404, code: "HttpError" },
        wire: {
          _tag: "ConvexNotFound",
          operation: "getProject",
          status: 404,
          code: "HttpError",
        },
      });
      yield* RuntimeMarker.verify({
        original: PlatformClients.ConvexConflict,
        copy: copy.ConvexConflict,
        typeId: "~@confect/alchemy/internal/PlatformClients/ConvexConflict",
        fields: { operation: "createProject", status: 409, code: "HttpError" },
        wire: {
          _tag: "ConvexConflict",
          operation: "createProject",
          status: 409,
          code: "HttpError",
        },
      });
    }),
);
