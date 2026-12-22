import * as NodeAssert from "node:assert/strict";
import * as Functions from "@distilled.cloud/convex/functions";
import * as Array from "effect/Array";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as DisposableBackend from "./DisposableBackend.ts";

export function success(response: Functions.UdfResponse) {
  NodeAssert.equal(response.status, "success");
  return response.value;
}

export const exerciseWorkpool = Effect.fn("DeploymentChecks.exerciseWorkpool")(
  function* (adminKey: Redacted.Redacted<string>) {
    yield* Console.log("Invoking Workpool");
    const queued = yield* Functions.mutation({
      path: "workpool:enqueue",
      args: {},
    });
    const workId = success(queued);
    NodeAssert.ok(typeof workId === "string");
    yield* Functions.query({ path: "workpool:status", args: { workId } }).pipe(
      Effect.map(success),
      Effect.flatMap(
        Schema.decodeUnknownEffect(
          Schema.Struct({
            state: Schema.Literals(["pending", "running", "finished"]),
          }),
        ),
      ),
      Effect.repeat({
        until: ({ state }) => state === "finished",
        schedule: Schedule.spaced("250 millis"),
      }),
    );
    yield* HttpClient.get(
      `${DisposableBackend.url}/api/stream_function_logs?cursor=0`,
      {
        headers: { Authorization: `Convex ${Redacted.value(adminKey)}` },
      },
    ).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap(
        HttpClientResponse.schemaBodyJson(
          Schema.Struct({
            entries: Schema.Array(
              Schema.Struct({ logLines: Schema.Array(Schema.String) }),
            ),
          }),
        ),
      ),
      Effect.repeat({
        until: (logs) =>
          Array.some(logs.entries, (entry) =>
            Array.some(entry.logLines, (line) =>
              String.includes(line, "Background work completed successfully"),
            ),
          ),
        schedule: Schedule.spaced("250 millis"),
      }),
      Effect.timeout("10 seconds"),
    );
  },
);
