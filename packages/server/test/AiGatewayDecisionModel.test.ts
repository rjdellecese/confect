import { Assert, Test } from "effect/testing";
import * as Number from "effect/Number";
import * as Result from "effect/Result";
import { mockGateway } from "./ConvexServer";
import * as Record from "effect/Record";
import * as Option from "effect/Option";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Decision from "effect/ai/Decision";
import * as DecisionModel from "effect/ai/DecisionModel";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { AiGatewayDecisionModel } from "@confect/server";
import * as InternalAiGatewayDecisionClient from "../src/internal/AiGatewayDecisionClient";
import { AiGatewayServiceToken } from "../src/internal/AiGatewayServiceToken";

const modelId = "typesafe/jev-1.13";

const TicketTriage = Decision.make({
  input: Schema.Struct({ message: Schema.String }),
  decisions: {
    priority: Decision.classify({
      instructions: "Choose the ticket priority",
      criteria: { urgent: "An outage", normal: "Has a workaround" },
    }),
    severity: Decision.rate({
      instructions: "Rate the impact",
      criteria: ["low", "medium", "high"],
    }),
    escalate: Decision.probability({
      instructions: "Needs human attention",
      criteria: { false: "Self-service", true: "Needs a human" },
    }),
  },
});

const responseBody = {
  id: "decision-test",
  model: modelId,
  answers: {
    priority: {
      type: "choice",
      choice: "urgent",
      probabilities: { urgent: 0.9, normal: 0.1 },
      confidence: 0.8,
    },
    severity: {
      type: "score",
      score: 1.7,
      probabilities: { "0": 0.1, "1": 0.1, "2": 0.8 },
      confidence: 0.7,
    },
    escalate: { type: "noul", noul: 0.95 },
  },
  usage: { input_tokens: 21, output_tokens: 3, cost: 0.0042 },
};

const clientLayer = (
  respond: (
    request: HttpClientRequest.HttpClientRequest,
  ) => Effect.Effect<HttpClientResponse.HttpClientResponse>,
) =>
  InternalAiGatewayDecisionClient.layer.pipe(
    Layer.provide(
      Layer.succeed(AiGatewayServiceToken, {
        get: () => Effect.succeed("decision-token"),
      }),
    ),
    Layer.provide(
      Layer.succeed(HttpClient.HttpClient, HttpClient.make(respond)),
    ),
  );

const jsonResponse = (
  request: HttpClientRequest.HttpClientRequest,
  body: unknown,
  status = 200,
) =>
  HttpClientResponse.fromWeb(
    request,
    new Response(
      Schema.encodeResult(Schema.fromJsonString(Schema.Unknown))(body).pipe(
        Result.getOrThrow,
      ),
      {
        status,
        headers: { "content-type": "application/json" },
      },
    ),
  );

export default Test.root("AiGatewayDecisionModel")(function* () {
  yield* Test.suite({
    label: "AiGatewayDecisionModel",
    shared: Layer.effectDiscard(mockGateway()),
  })(function* () {
    for (const [name, modelLayer] of [
      ["model", AiGatewayDecisionModel.model(modelId)],
      ["layer", AiGatewayDecisionModel.layer({ model: modelId })],
      [
        "make",
        Layer.effect(
          DecisionModel.DecisionModel,
          AiGatewayDecisionModel.make({ model: modelId }),
        ),
      ],
    ] as const) {
      yield* Test.test(
        `${name} sends all decision kinds in one authenticated request`,
      )(function* () {
        let requests = 0;
        const result = yield* Effect.gen(function* () {
          const services = yield* Layer.build(
            modelLayer.pipe(
              Layer.provide(
                clientLayer((request) =>
                  Effect.gen(function* () {
                    requests++;
                    Assert.strictEquals(request.method, "POST");
                    Assert.strictEquals(
                      request.url,
                      "https://ai-gateway.convex.dev/alpha/decisions",
                    );
                    Assert.strictEquals(
                      request.headers.authorization,
                      "Bearer decision-token",
                    );
                    Assert.strictEquals(request.body._tag, "Uint8Array");
                    if (request.body._tag === "Uint8Array") {
                      const pipeResult = yield* Schema.decodeEffect(
                        Schema.fromJsonString(Schema.Unknown),
                      )(new TextDecoder().decode(request.body.body)).pipe(
                        Effect.orDie,
                      );
                      Assert.equals(pipeResult, {
                        model: modelId,
                        state: { message: "Nobody can sign in" },
                        questions: {
                          priority: {
                            type: "choice",
                            instructions: "Choose the ticket priority",
                            criteria: {
                              urgent: "An outage",
                              normal: "Has a workaround",
                            },
                          },
                          severity: {
                            type: "score",
                            instructions: "Rate the impact",
                            criteria: ["low", "medium", "high"],
                          },
                          escalate: {
                            type: "noul",
                            instructions: "Needs human attention",
                            criteria: {
                              false: "Self-service",
                              true: "Needs a human",
                            },
                          },
                        },
                      });
                    }
                    return jsonResponse(request, responseBody);
                  }),
                ),
              ),
            ),
          );
          return yield* DecisionModel.decide(TicketTriage, {
            input: { message: "Nobody can sign in" },
          }).pipe(Effect.provideContext(services));
        }).pipe(Effect.scoped);

        Assert.strictEquals(requests, 1);
        Assert.strictEquals(result.answers.priority.label, "urgent");
        Assert.equals(result.answers.priority.probabilities, {
          urgent: 0.9,
          normal: 0.1,
        });
        Assert.strictEquals(result.answers.priority.confidence, 0.8);
        Assert.strictEquals(result.answers.severity.rating, 1.7);
        Assert.strictEquals(result.answers.severity.label, "high");
        Assert.equals(result.answers.severity.probabilities, {
          low: 0.1,
          medium: 0.1,
          high: 0.8,
        });
        Assert.strictEquals(result.answers.escalate.probability, 0.95);
        Assert.strictEquals(result.usage.inputTokens, 21);
        Assert.strictEquals(result.usage.outputTokens, 3);
      });
    }

    yield* Test.test("normalizes captured Jev choice and score distributions")(
      function* () {
        const definition = Decision.make({
          input: Schema.String,
          decisions: {
            neutral3: Decision.classify({
              instructions: "Choose a preliminary investigation group",
              criteria: {
                group_a: "A general investigation group",
                group_b: "A general investigation group",
                group_c: "A general investigation group",
              },
            }),
            urgency5: Decision.rate({
              instructions: "How urgently should the team respond?",
              criteria: [
                "No time pressure",
                "Low priority",
                "Normal response time",
                "Needs attention soon",
                "Immediate response required",
              ],
            }),
          },
        });
        const body = {
          ...responseBody,
          answers: {
            neutral3: {
              type: "choice",
              choice: "group_a",
              probabilities: { group_a: 0.93, group_b: 0.04, group_c: 0.02 },
              confidence: 0.9,
            },
            urgency5: {
              type: "score",
              score: 0.77,
              probabilities: {
                "0": 0.28,
                "1": 0.66,
                "2": 0.05,
                "3": 0,
                "4": 0,
              },
              confidence: 0.72,
            },
          },
        };
        const result = yield* Effect.gen(function* () {
          const services = yield* Layer.build(
            AiGatewayDecisionModel.model(modelId).pipe(
              Layer.provide(
                clientLayer((request) =>
                  Effect.succeed(jsonResponse(request, body)),
                ),
              ),
            ),
          );
          return yield* DecisionModel.decide(definition, {
            input: "Help",
          }).pipe(Effect.provideContext(services));
        }).pipe(Effect.scoped);
        Assert.strictEquals(result.answers.neutral3.label, "group_a");
        Assert.strictEquals(result.answers.urgency5.label, "Low priority");
        Assert.strictEquals(result.answers.urgency5.rating, 0.77);
        for (const [probabilities, expected] of [
          [
            result.answers.neutral3.probabilities,
            { group_a: 0.93, group_b: 0.04, group_c: 0.02 },
          ],
          [
            result.answers.urgency5.probabilities,
            {
              "No time pressure": 0.28,
              "Low priority": 0.66,
              "Normal response time": 0.05,
              "Needs attention soon": 0,
              "Immediate response required": 0,
            },
          ],
        ] as const) {
          for (const [label, probability] of Record.toEntries<string, number>(
            probabilities,
          )) {
            const expectedProbability = Option.getOrUndefined(
              Array.findFirst(
                Record.toEntries<string, number>(expected),
                ([key]) => key === label,
              ),
            )?.[1];
            Assert.ok(typeof expectedProbability === "number");
            Assert.ok(
              Math.abs(probability - expectedProbability / 0.99) < 1e-10,
            );
          }
          Assert.ok(
            Math.abs(
              Number.sumAll(Record.values<string, number>(probabilities)) - 1,
            ) < 1e-10,
          );
        }
      },
    );

    for (const [name, probabilities] of [
      ["zero totals", [0, 0, 0]],
      ["excessively low totals", [0.1, 0.1, 0.1]],
      ["excessively high totals", [0.8, 0.8, 0.8]],
      ["out-of-range values", [1.1, -0.1, 0]],
    ] as const) {
      yield* Test.suite(`rejects ${name}`)(function* () {
        for (const [decision, answer] of [
          [
            "priority",
            {
              ...responseBody.answers.priority,
              probabilities: {
                urgent: probabilities[0],
                normal: probabilities[1],
              },
            },
          ],
          [
            "severity",
            {
              ...responseBody.answers.severity,
              probabilities: {
                "0": probabilities[0],
                "1": probabilities[1],
                "2": probabilities[2],
              },
            },
          ],
        ] as const) {
          yield* Test.test(`for ${decision} despite rounding tolerance`)(
            function* () {
              const error = yield* Effect.gen(function* () {
                const services = yield* Layer.build(
                  AiGatewayDecisionModel.model(modelId).pipe(
                    Layer.provide(
                      clientLayer((request) =>
                        Effect.succeed(
                          jsonResponse(request, {
                            ...responseBody,
                            answers: {
                              ...responseBody.answers,
                              [decision]: answer,
                            },
                          }),
                        ),
                      ),
                    ),
                  ),
                );
                return yield* DecisionModel.decide(TicketTriage, {
                  input: { message: "Help" },
                }).pipe(Effect.provideContext(services));
              }).pipe(Effect.scoped, Effect.flip);
              Assert.ok(error._tag === "AiError");
              Assert.strictEquals(error.reason._tag, "InvalidOutputError");
            },
          );
        }
      });
    }

    for (const [name, body] of [
      ["missing answers", { ...responseBody, answers: {} }],
      [
        "missing distributions",
        {
          ...responseBody,
          answers: {
            ...responseBody.answers,
            priority: { type: "choice", choice: "urgent" },
          },
        },
      ],
      [
        "invalid distributions",
        {
          ...responseBody,
          answers: {
            ...responseBody.answers,
            priority: {
              ...responseBody.answers.priority,
              probabilities: { urgent: 0.9, normal: 0.9 },
            },
          },
        },
      ],
      [
        "invalid probabilities",
        {
          ...responseBody,
          answers: {
            ...responseBody.answers,
            escalate: { type: "noul", noul: 2 },
          },
        },
      ],
    ] as const) {
      yield* Test.test(`rejects ${name} through AiError`)(function* () {
        const error = yield* Effect.gen(function* () {
          const services = yield* Layer.build(
            AiGatewayDecisionModel.model(modelId).pipe(
              Layer.provide(
                clientLayer((request) =>
                  Effect.succeed(jsonResponse(request, body)),
                ),
              ),
            ),
          );
          return yield* DecisionModel.decide(TicketTriage, {
            input: { message: "Help" },
          }).pipe(Effect.provideContext(services));
        }).pipe(Effect.scoped, Effect.flip);
        Assert.ok(error._tag === "AiError");
        Assert.strictEquals(error.reason._tag, "InvalidOutputError");
      });
    }

    yield* Test.test("rejects scalar state without sending a request")(
      function* () {
        const definition = Decision.make({
          input: Schema.Finite,
          decisions: {
            escalate: Decision.probability({
              instructions: "Needs attention",
              criteria: { false: "No", true: "Yes" },
            }),
          },
        });
        const error = yield* Effect.gen(function* () {
          const services = yield* Layer.build(
            AiGatewayDecisionModel.model(modelId).pipe(
              Layer.provide(
                clientLayer(() => Effect.die("Unexpected HTTP request")),
              ),
            ),
          );
          return yield* DecisionModel.decide(definition, { input: 42 }).pipe(
            Effect.provideContext(services),
          );
        }).pipe(Effect.scoped, Effect.flip);
        Assert.ok(error._tag === "AiError");
        Assert.strictEquals(error.reason._tag, "InvalidUserInputError");
      },
    );

    yield* Test.test("preserves HTTP failures in the AiError channel")(
      function* () {
        const error = yield* Effect.gen(function* () {
          const services = yield* Layer.build(
            AiGatewayDecisionModel.model(modelId).pipe(
              Layer.provide(
                clientLayer((request) =>
                  Effect.succeed(
                    jsonResponse(
                      request,
                      {
                        error: {
                          message: "Temporarily unavailable",
                          type: "upstream_error",
                          code: "upstream_error",
                        },
                      },
                      503,
                    ),
                  ),
                ),
              ),
            ),
          );
          return yield* DecisionModel.decide(TicketTriage, {
            input: { message: "Help" },
          }).pipe(Effect.provideContext(services));
        }).pipe(Effect.scoped, Effect.flip);
        Assert.ok(error._tag === "AiError");
        Assert.strictEquals(error.reason._tag, "InternalProviderError");
      },
    );
  });
});
