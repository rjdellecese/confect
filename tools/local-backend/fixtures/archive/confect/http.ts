import { HttpRouter as ConfectRouter } from "@confect/server";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import refs from "./_generated/refs";
import type schema from "./_generated/schema";
import { QueryRunner } from "./_generated/services";

export default ConfectRouter.makeComponent<typeof schema>(
  HttpRouter.add(
    "GET",
    "/entries",
    Effect.gen(function* () {
      const args = yield* HttpServerRequest.schemaSearchParams(
        Schema.Struct({ caseId: Schema.String }),
      );
      const queries = yield* QueryRunner;
      const entries = yield* queries.runQuery(refs.public.events.list, args);
      return yield* HttpServerResponse.json(entries);
    }),
  ),
);
