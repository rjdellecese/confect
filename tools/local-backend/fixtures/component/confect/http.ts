import { HttpRouter as ConfectRouter } from "@confect/server";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import refs from "./_generated/refs";
import type schema from "./_generated/schema";
import { QueryRunner } from "./_generated/services";

export default ConfectRouter.makeComponent<typeof schema>(
  HttpRouter.add(
    "GET",
    "/location",
    Effect.gen(function* () {
      const queries = yield* QueryRunner;
      const path = yield* queries.runQuery(
        refs.internal.counter.counter.location,
      );
      return HttpServerResponse.text(path);
    }),
  ),
);
