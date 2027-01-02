import { Assert, Spy, Test } from "effect/testing";
import * as Layer from "effect/Layer";
import { mockGateway } from "./ConvexServer";
import * as OpenAiClient from "@effect/ai-openai-compat/OpenAiClient";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Stream from "effect/Stream";
import { AiGatewayLanguageClient } from "@confect/server";
import * as LanguageClient from "@confect/server/AiGatewayLanguageClient";

export default Test.root("AiGatewayLanguageClient")(function* () {
  yield* Test.suite("AiGatewayLanguageClient")(function* () {
    yield* Test.fn("exports the language client from the barrel and subpath")(
      () => {
        Assert.strictEquals(AiGatewayLanguageClient, LanguageClient);
        Assert.strictEquals(
          AiGatewayLanguageClient.AiGatewayLanguageClient,
          OpenAiClient.OpenAiClient,
        );
      },
    );

    for (const [constructor, make] of [
      ["make", AiGatewayLanguageClient.make],
      [
        "layer",
        Effect.gen(function* () {
          const services = yield* Layer.build(AiGatewayLanguageClient.layer);
          return yield* Effect.service(
            AiGatewayLanguageClient.AiGatewayLanguageClient,
          ).pipe(Effect.provideContext(services));
        }).pipe(Effect.scoped),
      ],
    ] as const) {
      yield* Test.suite(constructor)(function* () {
        yield* Test.test(
          "discovers each client's origin only when constructed",
        )(function* () {
          let discoveries = 0;
          const { getServiceToken, getServiceUrl } = yield* mockGateway({
            getServiceUrl: () =>
              Promise.resolve(
                ++discoveries === 1
                  ? "https://first.gateway.test"
                  : "https://second.gateway.test",
              ),
          });
          const urls: Array<string> = [];
          const construct = make.pipe(
            Effect.provideService(
              HttpClient.HttpClient,
              HttpClient.make((request) =>
                Effect.sync(() => {
                  urls.push(request.url);
                  Assert.strictEquals(
                    request.headers.authorization,
                    "Bearer test-token",
                  );
                  return HttpClientResponse.fromWeb(
                    request,
                    new Response("data: [DONE]\n\n"),
                  );
                }),
              ),
            ),
          );
          Assert.strictEquals(Spy.args(getServiceUrl).length, 0);
          const first = yield* construct;
          yield* first.client.post("/chat/completions");
          yield* first
            .createResponseStream({ model: "openai/gpt-4o-mini", messages: [] })
            .pipe(Effect.flatMap(([, stream]) => Stream.runDrain(stream)));
          const second = yield* construct;
          yield* second.client.get("/models");
          Assert.equals(urls, [
            "https://first.gateway.test/v1/chat/completions",
            "https://first.gateway.test/v1/chat/completions",
            "https://second.gateway.test/v1/models",
          ]);
          Assert.equals(Spy.args(getServiceUrl), [
            ["ai-gateway"],
            ["ai-gateway"],
          ]);
          Assert.strictEquals(Spy.args(getServiceToken).length, 5);
        });

        yield* Test.test(
          "preserves discovery failures without a fallback request",
        )(function* () {
          const failure = { reason: "Service discovery unavailable" };
          const { getServiceToken, getServiceUrl } = yield* mockGateway({
            getServiceUrl: () => Promise.reject(failure),
          });
          const result = yield* make.pipe(
            Effect.provideService(
              HttpClient.HttpClient,
              HttpClient.make(() => Effect.die("Unexpected HTTP request")),
            ),
            Effect.exit,
          );
          Assert.equals(result, Exit.die(failure));
          Assert.equals(Spy.args(getServiceUrl), [["ai-gateway"]]);
          Assert.strictEquals(Spy.args(getServiceToken).length, 1);
        });

        yield* Test.test(
          "authenticates language requests with the action token",
        )(function* () {
          const { getServiceToken } = yield* mockGateway();
          const client = yield* make.pipe(
            Effect.provideService(
              HttpClient.HttpClient,
              HttpClient.make((request) =>
                Effect.sync(() => {
                  Assert.strictEquals(
                    request.url,
                    "https://ai-gateway.convex.dev/v1/chat/completions",
                  );
                  Assert.strictEquals(
                    request.headers.authorization,
                    "Bearer test-token",
                  );
                  return HttpClientResponse.fromWeb(request, Response.json({}));
                }),
              ),
            ),
          );

          yield* client.client.post("/chat/completions");
          Assert.equals(Spy.args(getServiceToken), [
            ["ai-gateway"],
            ["ai-gateway"],
          ]);
        });

        for (const mode of ["http", "stream"] as const) {
          yield* Test.test(
            `uses refreshed credentials for each ${mode} request`,
          )(function* () {
            const tokens = [
              "construction-token",
              "first-request-token",
              "refreshed-token",
            ];
            const { getServiceToken } = yield* mockGateway({
              getServiceToken: () =>
                Promise.resolve(Assert.present(tokens.shift())),
            });
            const authorizations: Array<string | undefined> = [];
            const client = yield* make.pipe(
              Effect.provideService(
                HttpClient.HttpClient,
                HttpClient.make((request) =>
                  Effect.sync(() => {
                    authorizations.push(request.headers.authorization);
                    return HttpClientResponse.fromWeb(
                      request,
                      new Response("data: [DONE]\n\n", {
                        headers: { "content-type": "text/event-stream" },
                      }),
                    );
                  }),
                ),
              ),
            );
            const request =
              mode === "http"
                ? client.client.post("/chat/completions")
                : client
                    .createResponseStream({
                      model: "openai/gpt-4o-mini",
                      messages: [],
                    })
                    .pipe(
                      Effect.flatMap(([, stream]) => Stream.runDrain(stream)),
                    );

            yield* request;
            yield* request;

            Assert.equals(authorizations, [
              "Bearer first-request-token",
              "Bearer refreshed-token",
            ]);
            Assert.equals(Spy.args(getServiceToken), [
              ["ai-gateway"],
              ["ai-gateway"],
              ["ai-gateway"],
            ]);
          });
        }

        for (const { name, ErrorType } of [
          {
            name: "AiGatewayDisabled",
            ErrorType: AiGatewayLanguageClient.AiGatewayDisabled,
          },
          {
            name: "AiGatewayUnavailable",
            ErrorType: AiGatewayLanguageClient.AiGatewayUnavailable,
          },
        ]) {
          yield* Test.test(`reports request-time ${name} as an AI error`)(
            function* () {
              let requests = 0;
              const failure = { code: ErrorType.make()._tag };
              yield* mockGateway({
                getServiceToken: () =>
                  ++requests === 1
                    ? Promise.resolve("construction-token")
                    : Promise.reject(failure),
              });
              const client = yield* make.pipe(
                Effect.provideService(
                  HttpClient.HttpClient,
                  HttpClient.make(() => Effect.die("Unexpected HTTP request")),
                ),
              );
              const error = yield* client
                .createResponse({ model: "openai/gpt-4o-mini", messages: [] })
                .pipe(Effect.flip);

              Assert.strictEquals(error._tag, "AiError");
              Assert.strictEquals(error.reason._tag, "NetworkError");
              if (error.reason._tag !== "NetworkError") {
                return;
              }
              Assert.strictEquals(
                error.reason.description,
                ErrorType.make().message,
              );
            },
          );
        }

        for (const { name, ErrorType } of [
          {
            name: "AiGatewayDisabled",
            ErrorType: AiGatewayLanguageClient.AiGatewayDisabled,
          },
          {
            name: "AiGatewayUnavailable",
            ErrorType: AiGatewayLanguageClient.AiGatewayUnavailable,
          },
        ]) {
          yield* Test.test(`preserves ${name} before HTTP`)(function* () {
            const failure = { code: ErrorType.make()._tag };
            yield* mockGateway({
              getServiceToken: () => Promise.reject(failure),
            });
            const error = yield* make.pipe(
              Effect.provideService(
                HttpClient.HttpClient,
                HttpClient.make(() => Effect.die("Unexpected HTTP request")),
              ),
              Effect.flip,
            );
            Assert.strictEquals(error.constructor, ErrorType);
          });
        }
      });
    }
  });
});
