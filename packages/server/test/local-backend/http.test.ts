import * as Layer from "effect/Layer";
import { GenericId, Ref } from "@confect/core";
import { Assert, Test } from "effect/testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as LocalBackend from "confect-local-backend/LocalBackend";
import refs from "confect-local-backend/refs";

export default Test.root("http")(function* () {
  yield* Test.suite({
    label: "HttpRouter",
    shared: Layer.merge(LocalBackend.layer, FetchHttpClient.layer),
  })(function* () {
    yield* Test.test(
      "runs filtered vector searches from plain routes and HttpApi endpoints",
    )(function* () {
      const { client } = yield* LocalBackend.LocalBackend;
      const caseId = "http-vector-search";
      const ids = yield* Ref.runWithCodec(
        refs.public.groups.httpVectors.seed,
        { caseId },
        (ref, args) => client.mutation(ref, args),
      );
      for (const path of ["/vector-search", "/api/vector-search"]) {
        for (const filter of [caseId, `${caseId}-missing`, caseId]) {
          const response = yield* HttpClient.get(
            `http://127.0.0.1:3211${path}?caseId=${filter}`,
          );
          Assert.strictEquals(response.status, 200);
          const matches = yield* response.json.pipe(
            Effect.flatMap(
              Schema.decodeUnknownEffect(
                Schema.Array(
                  Schema.Struct({
                    _id: GenericId.GenericId("httpVectors"),
                    _score: Schema.Finite,
                  }),
                ),
              ),
            ),
          );
          if (filter !== caseId) {
            Assert.equals(matches, []);
          } else {
            Assert.equals(
              Array.map(matches, (match) => match._id),
              ids,
            );
            Assert.lessThan(Math.abs(matches[0]?._score - 1), 0.005);
            Assert.lessThan(Math.abs(matches[1]?._score - 0), 0.005);
          }
        }
      }
    });

    yield* Test.test("streams a 100 MiB response through the Effect router")(
      function* () {
        const response = yield* HttpClient.get(
          "http://127.0.0.1:3211/large-stream",
        );

        Assert.strictEquals(response.status, 200);
        Assert.strictEquals(
          response.headers["content-type"],
          "application/octet-stream",
        );
        const bytes = yield* response.stream.pipe(
          Stream.runFold(
            () => 0,
            (total, chunk) => {
              Assert.isTrue(chunk.every((byte) => byte === 120));
              return total + chunk.byteLength;
            },
          ),
        );
        Assert.strictEquals(bytes, 100 * 1024 * 1024);
      },
    );
  });
});
