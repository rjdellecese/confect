import { Assert, Spy, Test } from "effect/testing";
import * as Layer from "effect/Layer";
import { mockGateway } from "./ConvexServer";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import {
  AiGatewayLanguageClient,
  AiGatewayDecisionClient,
} from "@confect/server";

export default Test.root("AiGatewayDecisionClient")(function* () {
  yield* Test.suite("AiGatewayDecisionClient")(function* () {
    for (const [constructor, make] of [
      ["make", AiGatewayDecisionClient.make],
      [
        "layer",
        Effect.gen(function* () {
          const services = yield* Layer.build(AiGatewayDecisionClient.layer);
          return yield* Effect.service(
            AiGatewayDecisionClient.AiGatewayDecisionClient,
          ).pipe(Effect.provideContext(services));
        }).pipe(Effect.scoped),
      ],
    ] as const) {
      yield* Test.suite(constructor)(function* () {
        yield* Test.test(
          "discovers each client's origin while retaining decision routes",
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
                    Response.json({
                      model: "typesafe/jev-1.13",
                      answers: { urgent: { type: "noul", noul: 0.9 } },
                      usage: { input_tokens: 10, output_tokens: 1 },
                    }),
                  );
                }),
              ),
            ),
          );
          const payload = {
            model: "typesafe/jev-1.13",
            state: "Help",
            questions: {
              urgent: { type: "noul" as const, instructions: "Is it urgent?" },
            },
          };
          Assert.strictEquals(Spy.args(getServiceUrl).length, 0);
          const first = yield* construct;
          yield* first.createDecisions(payload);
          yield* first.createDecisions(payload);
          const second = yield* construct;
          yield* second.createDecisions(payload);
          Assert.equals(urls, [
            "https://first.gateway.test/alpha/decisions",
            "https://first.gateway.test/alpha/decisions",
            "https://second.gateway.test/alpha/decisions",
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

        yield* Test.test("acquires a token once and authenticates decisions")(
          function* () {
            const { getServiceToken } = yield* mockGateway();
            let requests = 0;
            const client = yield* make.pipe(
              Effect.provideService(
                HttpClient.HttpClient,
                HttpClient.make((request) =>
                  Effect.sync(() => {
                    requests++;
                    Assert.strictEquals(
                      request.url,
                      "https://ai-gateway.convex.dev/alpha/decisions",
                    );
                    Assert.strictEquals(
                      request.headers.authorization,
                      "Bearer test-token",
                    );
                    return HttpClientResponse.fromWeb(
                      request,
                      Response.json({
                        model: "typesafe/jev-1.13",
                        answers: { urgent: { type: "noul", noul: 0.9 } },
                        usage: { input_tokens: 10, output_tokens: 1 },
                      }),
                    );
                  }),
                ),
              ),
            );
            const payload = {
              model: "typesafe/jev-1.13",
              state: "Help",
              questions: {
                urgent: {
                  type: "noul" as const,
                  instructions: "Is it urgent?",
                },
              },
            };
            yield* client.createDecisions(payload);
            yield* client.createDecisions(payload);
            Assert.strictEquals(requests, 2);
            Assert.strictEquals(Spy.args(getServiceToken).length, 3);
            Assert.equals(Spy.args(getServiceToken)[0], ["ai-gateway"]);
          },
        );

        yield* Test.test("uses refreshed credentials for subsequent decisions")(
          function* () {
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
                      Response.json({
                        model: "typesafe/jev-1.13",
                        answers: { urgent: { type: "noul", noul: 0.9 } },
                        usage: { input_tokens: 10, output_tokens: 1 },
                      }),
                    );
                  }),
                ),
              ),
            );
            const payload = {
              model: "typesafe/jev-1.13",
              state: "Help",
              questions: {
                urgent: {
                  type: "noul" as const,
                  instructions: "Is it urgent?",
                },
              },
            };

            yield* client.createDecisions(payload);
            yield* client.createDecisions(payload);

            Assert.equals(authorizations, [
              "Bearer first-request-token",
              "Bearer refreshed-token",
            ]);
            Assert.equals(Spy.args(getServiceToken), [
              ["ai-gateway"],
              ["ai-gateway"],
              ["ai-gateway"],
            ]);
          },
        );

        for (const { name, ErrorType } of [
          {
            name: "AiGatewayDisabled",
            ErrorType: AiGatewayDecisionClient.AiGatewayDisabled,
          },
          {
            name: "AiGatewayUnavailable",
            ErrorType: AiGatewayDecisionClient.AiGatewayUnavailable,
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
                .createDecisions({
                  model: "typesafe/jev-1.13",
                  state: "Help",
                  questions: {},
                })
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
            ErrorType: AiGatewayDecisionClient.AiGatewayDisabled,
          },
          {
            name: "AiGatewayUnavailable",
            ErrorType: AiGatewayDecisionClient.AiGatewayUnavailable,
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
            Assert.strictEquals(error._tag, ErrorType.make()._tag);
          });
        }
      });
    }

    yield* Test.fn("shares the existing gateway error types")(() => {
      Assert.strictEquals(
        AiGatewayDecisionClient.AiGatewayDisabled,
        AiGatewayLanguageClient.AiGatewayDisabled,
      );
      Assert.strictEquals(
        AiGatewayDecisionClient.AiGatewayUnavailable,
        AiGatewayLanguageClient.AiGatewayUnavailable,
      );
    });
  });
});
