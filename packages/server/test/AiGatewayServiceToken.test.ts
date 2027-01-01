import { Assert, Test } from "effect/testing";
import * as RuntimeMarker from "./RuntimeMarker";
import * as Result from "effect/Result";
import { AiGatewayLanguageClient } from "@confect/server";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as AiGatewayServiceToken from "../src/internal/AiGatewayServiceToken";

const CONVEX_AI_GATEWAY_DISABLED_MESSAGE =
  "The Convex AI gateway is not enabled for your team. Upgrade to a paid plan to enable it, or contact support@convex.dev if you believe this is an error.";

const CONVEX_AI_GATEWAY_UNAVAILABLE_MESSAGE =
  '`getServiceToken("ai-gateway")` isn\'t available on this deployment because the AI gateway is a Convex Cloud service. Deploy to Convex Cloud, or call your model provider directly with your own API key.';

const getServiceTokenError = (rejection: unknown) =>
  AiGatewayServiceToken.make(() => Promise.reject(rejection))
    .get("ai-gateway")
    .pipe(Effect.flip);

const nodeActionCallbackError = (
  prefix: string,
  code: "AiGatewayDisabled" | "AiGatewayUnavailable",
  message: string,
): Error =>
  new Error(
    `${prefix}: ${Schema.encodeResult(Schema.fromJsonString(Schema.Unknown))({ code, message }).pipe(Result.getOrThrow)}`,
  );

export default Test.root("AiGatewayServiceToken")(function* () {
  yield* Test.suite("AiGatewayServiceToken")(function* () {
    yield* Test.fn("exposes a schema for service-token failures")(() => {
      const isAiGatewayError = Schema.is(
        AiGatewayLanguageClient.AiGatewayError,
      );

      Assert.isTrue(
        isAiGatewayError(AiGatewayLanguageClient.AiGatewayDisabled.make()),
      );
      Assert.isTrue(
        isAiGatewayError(AiGatewayLanguageClient.AiGatewayUnavailable.make()),
      );
      Assert.isFalse(isAiGatewayError(new Error("unexpected")));
    });

    yield* Test.test("maps a disabled gateway in the default runtime")(
      function* () {
        const error = yield* getServiceTokenError(
          new Error(CONVEX_AI_GATEWAY_DISABLED_MESSAGE),
        );

        Assert.instanceOf(error, AiGatewayLanguageClient.AiGatewayDisabled);
        Assert.strictEquals(
          error.message,
          "The Convex AI gateway is disabled. Your team may be on the free plan, or the gateway may have been disabled for your team. Upgrade to a paid plan, or email support@convex.dev if this looks wrong.",
        );
      },
    );

    yield* Test.test("maps a disabled gateway in the Node runtime")(
      function* () {
        const error = yield* getServiceTokenError(
          nodeActionCallbackError(
            "Transient error while running create service token",
            "AiGatewayDisabled",
            CONVEX_AI_GATEWAY_DISABLED_MESSAGE,
          ),
        );

        Assert.instanceOf(error, AiGatewayLanguageClient.AiGatewayDisabled);
      },
    );

    yield* Test.test("maps an unavailable gateway in the default runtime")(
      function* () {
        const error = yield* getServiceTokenError(
          new Error(CONVEX_AI_GATEWAY_UNAVAILABLE_MESSAGE),
        );

        Assert.instanceOf(error, AiGatewayLanguageClient.AiGatewayUnavailable);
        Assert.strictEquals(
          error.message,
          "The Convex AI gateway is unavailable on this deployment. For local development, log in, link the deployment to a Convex project, and update the Convex CLI and local backend. Anonymous and self-hosted deployments cannot use the gateway; call the model provider directly with your own API key instead.",
        );
      },
    );

    yield* Test.test("maps an unavailable gateway in the Node runtime")(
      function* () {
        const error = yield* getServiceTokenError(
          nodeActionCallbackError(
            "Invalid create service token request",
            "AiGatewayUnavailable",
            CONVEX_AI_GATEWAY_UNAVAILABLE_MESSAGE,
          ),
        );

        Assert.instanceOf(error, AiGatewayLanguageClient.AiGatewayUnavailable);
      },
    );

    yield* Test.test("treats unexpected rejections as defects")(function* () {
      const unexpected = new Error(
        "NotAiGatewayDisabled is not a documented error code",
      );
      const serviceToken = AiGatewayServiceToken.make(() =>
        Promise.reject(unexpected),
      );

      const exit = yield* serviceToken.get("ai-gateway").pipe(Effect.exit);

      Assert.equals(exit, Exit.die(unexpected));
    });

    yield* Test.suite("transformClientRequest")(function* () {
      yield* Test.test(
        "looks up a token for each concurrent request without mutating inputs",
      )(function* () {
        let tokenCalls = 0;
        const tokens = new Set<string | undefined>();
        const client = HttpClient.make((request) =>
          Effect.sync(() => {
            tokens.add(request.headers.authorization);
            return HttpClientResponse.fromWeb(request, new Response());
          }),
        ).pipe(
          AiGatewayServiceToken.transformClientRequest({
            get: () => Effect.sync(() => `token-${++tokenCalls}`),
          }),
        );
        const request = HttpClientRequest.get(
          "https://ai-gateway.convex.dev/v1/models",
        ).pipe(
          HttpClientRequest.setHeader("authorization", "Bearer stale-token"),
        );

        yield* Effect.all([client.execute(request), client.execute(request)], {
          concurrency: "unbounded",
        });

        Assert.strictEquals(tokenCalls, 2);
        Assert.equals(tokens, new Set(["Bearer token-1", "Bearer token-2"]));
        Assert.strictEquals(
          request.headers.authorization,
          "Bearer stale-token",
        );
      });

      for (const { name, ErrorType } of [
        {
          name: "AiGatewayDisabled",
          ErrorType: AiGatewayServiceToken.AiGatewayDisabled,
        },
        {
          name: "AiGatewayUnavailable",
          ErrorType: AiGatewayServiceToken.AiGatewayUnavailable,
        },
      ]) {
        yield* Test.test(
          `preserves ${name} as the HTTP failure cause without sending`,
        )(function* () {
          const cause = ErrorType.make();
          const client = HttpClient.make(() =>
            Effect.die("Unexpected HTTP request"),
          ).pipe(
            AiGatewayServiceToken.transformClientRequest({
              get: () => Effect.fail(cause),
            }),
          );
          const error = yield* client
            .get("https://ai-gateway.convex.dev/v1/models")
            .pipe(Effect.flip);

          Assert.strictEquals(error._tag, "HttpClientError");
          Assert.strictEquals(error.reason._tag, "TransportError");
          if (error.reason._tag !== "TransportError") {
            return;
          }
          Assert.strictEquals(error.reason.cause, cause);
          Assert.strictEquals(error.reason.description, cause.message);
        });
      }

      yield* Test.test("keeps unexpected token failures as defects")(
        function* () {
          const defect = new Error("Unexpected token failure");
          const client = HttpClient.make(() =>
            Effect.die("Unexpected HTTP request"),
          ).pipe(
            AiGatewayServiceToken.transformClientRequest({
              get: () => Effect.die(defect),
            }),
          );
          const exit = yield* client
            .get("https://ai-gateway.convex.dev/v1/models")
            .pipe(Effect.exit);

          Assert.equals(exit, Exit.die(defect));
        },
      );
    });
  });

  yield* Test.test(
    "recognizes its errors by their runtime markers across module copies",
  )(function* () {
    const copy = yield* RuntimeMarker.reimport<typeof AiGatewayServiceToken>(
      "internal/AiGatewayServiceToken",
    );
    yield* RuntimeMarker.verify({
      original: AiGatewayServiceToken.AiGatewayDisabled,
      copy: copy.AiGatewayDisabled,
      typeId:
        "~@confect/server/internal/AiGatewayServiceToken/AiGatewayDisabled",
      fields: {},
      wire: { _tag: "AiGatewayDisabled" },
    });
    yield* RuntimeMarker.verify({
      original: AiGatewayServiceToken.AiGatewayUnavailable,
      copy: copy.AiGatewayUnavailable,
      typeId:
        "~@confect/server/internal/AiGatewayServiceToken/AiGatewayUnavailable",
      fields: {},
      wire: { _tag: "AiGatewayUnavailable" },
    });
  });
});
