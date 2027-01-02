import * as assert from "node:assert/strict";
import { expectTypeOf } from "expect-type";
import { Assert, Test, Spy } from "effect/testing";
import { HttpRouter as HttpRouter_ } from "@confect/server";
import * as Storage from "@confect/server/Storage";
import { StorageReader } from "@confect/server/StorageReader";
import { convexTest } from "convex-test";
import * as Convex from "convex/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import notesTable from "./fixtures/confect/_generated/tables/notes";
import {
  DatabaseWriter,
  VectorSearch,
} from "./fixtures/confect/_generated/services";
import { Id } from "./fixtures/confect/_generated/id";
import { NotesApi } from "./fixtures/confect/http";
import * as TestConfect from "./TestConfect";
import convexSchema from "./fixtures/confect/_generated/convexSchema";

export default Test.root("http")(function* () {
  yield* Test.suite("HttpRouter native action contexts")(function* () {
    yield* Test.test("binds vector search to each request's native context")(
      function* () {
        const calls: Array<string> = [];
        const http = HttpRouter_.make(
          HttpRouter.add(
            "GET",
            "/search",
            Effect.gen(function* () {
              const search = yield* VectorSearch;
              const matches = yield* search("notes", "embedding", {
                vector: [1, ...Array<number>(1535).fill(0)],
              });
              return yield* HttpServerResponse.json(matches);
            }),
          ),
        );
        const [action] = Assert.present(http.lookup("/search", "GET"));
        Assert.hasProperty(action, "_handler");
        const handler = action._handler as Parameters<
          typeof Convex.httpActionGeneric
        >[0];
        http.route({
          method: "GET",
          path: "/search",
          handler: Convex.httpActionGeneric((ctx, request) => {
            const actionCtx: typeof ctx = {
              ...ctx,
              vectorSearch(table, index, query) {
                Assert.strictEquals(this, actionCtx);
                const requestId = request.headers.get("x-request-id");
                Assert.ok(requestId !== null);
                calls.push(requestId);
                return ctx.vectorSearch(table, index, query);
              },
            };
            return handler(actionCtx, request);
          }),
        });
        const t = convexTest(convexSchema, {
          ...import.meta.glob("./fixtures/convex/_generated/*.js"),
          "./fixtures/convex/http.ts": () => Promise.resolve({ default: http }),
        });
        yield* Effect.forEach(
          ["first", "second"],
          (requestId) =>
            Effect.gen(function* () {
              const response = yield* Effect.promise(() =>
                t.fetch("/search", { headers: { "x-request-id": requestId } }),
              );
              Assert.strictEquals(response.status, 200);
              const matches = yield* Effect.promise(() => response.json());
              Assert.equals(matches, []);
            }),
          { concurrency: "unbounded" },
        );
        Assert.strictEquals(calls.length, 2);
        Assert.containsAll(calls, ["first", "second"]);
      },
    );

    yield* Test.test(
      "provides filtered vector search to plain routes, HttpApi handlers, and middleware",
    )(function* () {
      const vector = [1, ...Array<number>(1535).fill(0)];
      const resultsSchema = Schema.Array(
        Schema.Struct({ _id: Id("notes"), _score: Schema.Finite }),
      );
      const querySchema = Schema.Struct({ tag: Schema.String });
      const search = Effect.fn("http.searchNotes")(function* (tag: string) {
        const vectorSearch = yield* VectorSearch;
        return yield* vectorSearch("notes", "embedding", {
          vector,
          limit: 10,
          filter: (q) => q.eq("tag", tag),
        });
      });
      class SearchApi extends HttpApi.make("SearchApi").add(
        HttpApiGroup.make("search").add(
          HttpApiEndpoint.get("notes", "/api/vector-search", {
            query: querySchema,
            success: resultsSchema,
          }),
        ),
      ) {}
      const handlers = HttpApiBuilder.group(SearchApi, "search", (group) =>
        group.handle("notes", ({ query }) => search(query.tag)),
      );
      const http = HttpRouter_.make(
        Layer.mergeAll(
          HttpRouter.add(
            "GET",
            "/vector-search",
            Effect.gen(function* () {
              const { tag } =
                yield* HttpServerRequest.schemaSearchParams(querySchema);
              const matches = yield* search(tag);
              return yield* HttpServerResponse.json(matches);
            }),
          ),
          HttpApiBuilder.layer(SearchApi).pipe(Layer.provide(handlers)),
          HttpRouter.middleware(
            (app) =>
              Effect.gen(function* () {
                const request = yield* HttpServerRequest.HttpServerRequest;
                const tag =
                  new URL(request.url, "http://localhost").searchParams.get(
                    "tag",
                  ) ?? "";
                const matches = yield* search(tag);
                const response = yield* app;
                return HttpServerResponse.setHeader(
                  response,
                  "x-vector-matches",
                  String(matches.length),
                );
              }),
            { global: true },
          ),
        ),
      );
      const t = convexTest(convexSchema, {
        ...import.meta.glob("./fixtures/convex/_generated/*.js"),
        "./fixtures/convex/http.ts": () => Promise.resolve({ default: http }),
      });
      for (const path of ["/vector-search", "/api/vector-search"]) {
        const response = yield* Effect.promise(() =>
          t.fetch(`${path}?tag=alpha`),
        );
        Assert.strictEquals(response.status, 200);
        Assert.strictEquals(response.headers.get("x-vector-matches"), "0");
        const matches = yield* Effect.promise(() => response.json());
        Assert.equals(matches, []);
      }
      const alpha = yield* Effect.promise(() =>
        t.run((ctx) =>
          ctx.db.insert("notes", {
            text: "alpha",
            tag: "alpha",
            embedding: vector,
          }),
        ),
      );
      const beta = yield* Effect.promise(() =>
        t.run((ctx) =>
          ctx.db.insert("notes", {
            text: "beta",
            tag: "beta",
            embedding: vector,
          }),
        ),
      );
      const ids = { alpha, beta };
      for (const path of ["/vector-search", "/api/vector-search"]) {
        for (const tag of ["alpha", "beta", "missing", "alpha"] as const) {
          const response = yield* Effect.promise(() =>
            t.fetch(`${path}?tag=${tag}`),
          );
          Assert.strictEquals(response.status, 200);
          const matches = yield* Effect.promise(() => response.json()).pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(resultsSchema)),
          );
          Assert.strictEquals(
            response.headers.get("x-vector-matches"),
            String(matches.length),
          );
          if (tag === "missing") {
            Assert.equals(matches, []);
          } else {
            Assert.strictEquals(matches.length, 1);
            Assert.strictEquals(matches[0]?._id, ids[tag]);
            Assert.closeTo(Assert.present(matches[0]?._score), 1, 0.005);
          }
        }
      }
    });

    yield* Test.test(
      "provides unified storage and both writer capabilities to HTTP handlers",
    )(function* () {
      const http = HttpRouter_.make(
        HttpRouter.add(
          "GET",
          "/storage",
          Effect.gen(function* () {
            const storage = yield* Storage.Storage;
            const legacy = yield* StorageReader;
            const generateUploadUrlResult = yield* storage.generateUploadUrl;
            Assert.instanceOf(generateUploadUrlResult, URL);
            const id = yield* storage.store(new Blob(["HTTP storage"]));
            Assert.strictEquals(
              (yield* storage.getUrl(id)).href,
              (yield* legacy.getUrl(id)).href,
            );
            const blob = yield* storage.get(id);
            const contents = yield* Effect.promise(() => blob.text());
            yield* storage.delete(id);
            Assert.strictEquals((yield* Effect.flip(storage.get(id))).id, id);
            return HttpServerResponse.text(contents);
          }).pipe(Effect.orDie),
        ),
      );
      const t = convexTest(convexSchema, {
        ...import.meta.glob("./fixtures/convex/_generated/*.js"),
        "./fixtures/convex/http.ts": () => Promise.resolve({ default: http }),
      });
      const response = yield* Effect.promise(() => t.fetch("/storage"));
      Assert.strictEquals(response.status, 200);
      const promiseResult = yield* Effect.promise(() => response.text());
      Assert.strictEquals(promiseResult, "HTTP storage");
    });
  });

  yield* Test.suite({ label: "HttpRouter routes", layer: TestConfect.layer })(
    function* () {
      yield* Test.test(
        "uses each request's console and respects route logger overrides",
      )(function* () {
        const c = yield* TestConfect.TestConfect;
        const original = globalThis.console;
        const first = {
          ...original,
          warn: Spy.make<Array<unknown>>(),
          log: Spy.make<Array<unknown>>(),
        };
        const second = {
          ...original,
          warn: Spy.make<Array<unknown>>(),
          log: Spy.make<Array<unknown>>(),
        };
        yield* Effect.gen(function* () {
          globalThis.console = first;
          Assert.strictEquals((yield* c.fetch("/logging")).status, 200);
          globalThis.console = second;
          Assert.strictEquals((yield* c.fetch("/logging")).status, 200);
          Assert.strictEquals(
            (yield* c.fetch("/logging/disabled")).status,
            200,
          );
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              globalThis.console = original;
            }),
          ),
        );
        for (const console of [first, second]) {
          const warnings = Spy.args(console.warn);
          Assert.strictEquals(warnings.length, 1);
          Assert.strictEquals(warnings[0].length, 1);
          assert.partialDeepStrictEqual(warnings[0][0], {
            level: "WARN",
            message: "HTTP request",
          });
          Assert.strictEquals(Spy.calls(console.log).length, 0);
        }
      });

      yield* Test.test(
        "serves an HttpApi endpoint whose handler uses a Confect service",
      )(function* () {
        const c = yield* TestConfect.TestConfect;

        const text = "Hello, HTTP!";

        yield* c.run(
          Effect.gen(function* () {
            const writer = yield* DatabaseWriter;

            return yield* writer.table(notesTable).insert({ text });
          }),
          Id("notes"),
        );

        const response = yield* c.fetch("/api/notes");
        Assert.equals(response.status, 200);

        const json: unknown = yield* Effect.promise(() => response.json());
        const body = yield* Schema.decodeUnknownEffect(
          Schema.Array(Schema.Struct({ text: Schema.String })),
        )(json);
        Assert.equals(body.length, 1);
        Assert.equals(body[0]?.text, text);
      });

      yield* Test.test("serves a second HttpApi merged onto the same router")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          const response = yield* c.fetch("/meta/ping");
          Assert.equals(response.status, 200);
          const promiseResult2 = yield* Effect.promise(() => response.json());
          Assert.equals(promiseResult2, "pong");
        },
      );

      yield* Test.test(
        "serves a plain HttpRouter.add route through global middleware",
      )(function* () {
        const c = yield* TestConfect.TestConfect;

        const response = yield* c.fetch("/health");
        Assert.equals(response.status, 200);
        const promiseResult3 = yield* Effect.promise(() => response.text());
        Assert.equals(promiseResult3, "OK");
        Assert.equals(response.headers.get("x-confect-middleware"), "applied");
      });

      yield* Test.test("serves the Scalar docs page")(function* () {
        const c = yield* TestConfect.TestConfect;

        const response = yield* c.fetch("/api/docs");
        Assert.equals(response.status, 200);
        Assert.includes(
          Assert.present(response.headers.get("content-type")),
          "text/html",
        );
      });

      yield* Test.test(
        "a plain Convex route on the returned router shadows the catch-all",
      )(function* () {
        const c = yield* TestConfect.TestConfect;

        const response = yield* c.fetch("/convex-native");
        Assert.equals(response.status, 200);
        const promiseResult4 = yield* Effect.promise(() => response.text());
        Assert.equals(promiseResult4, "native");
        // The Effect router (and so its global middleware) never ran.
        Assert.equals(response.headers.get("x-confect-middleware"), null);
      });

      yield* Test.test("unmatched paths get the Effect router's 404")(
        function* () {
          const c = yield* TestConfect.TestConfect;

          const response = yield* c.fetch("/no-such-route");
          Assert.equals(response.status, 404);
        },
      );
    },
  );

  yield* Test.suite("HttpRouter.make type-level guarantees")(function* () {
    yield* Test.fn(
      "rejects a routes layer whose group handlers are not provided",
    )(() => {
      const routes = HttpApiBuilder.layer(NotesApi);
      expectTypeOf(routes).not.toExtend<
        Parameters<typeof HttpRouter_.make>[0]
      >();
    });
  });
});
