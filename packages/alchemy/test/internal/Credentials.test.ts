import * as Credentials from "../../src/internal/Credentials";
import { httpClient } from "../fixtures/Fetch";
import { expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

const teamTokenDetails = {
  id: 3,
  teamId: 7,
  name: "ci",
  createTime: 100,
  type: "teamToken",
};

it.effect(
  "asks Convex about the access token on first use, keeps the answer, and asks again after a failure",
  () =>
    Effect.gen(function* () {
      const requests: Array<Request> = [];
      const answers = [
        () =>
          Response.json({ code: "Forbidden", message: "" }, { status: 403 }),
        () => Response.json(teamTokenDetails),
      ];
      const context = yield* Layer.build(
        Redacted.make("test-only-token").pipe(
          Effect.succeed,
          Credentials.layer,
          Layer.provide(
            httpClient((requestInput, requestInit) => {
              requests.push(new Request(requestInput, requestInit));
              const answer = answers.shift() ?? (() => Response.error());
              return Promise.resolve(answer());
            }),
          ),
        ),
      );
      const { tokenDetails } = yield* Effect.provide(
        Effect.service(Credentials.Credentials),
        context,
      );
      expect(requests).toEqual([]);
      const failure = yield* Effect.flip(tokenDetails);
      expect(failure).toMatchObject({ _tag: "Forbidden" });
      const firstAnswer = yield* tokenDetails;
      const cachedAnswer = yield* tokenDetails;
      expect(firstAnswer).toEqual(teamTokenDetails);
      expect(cachedAnswer).toEqual(teamTokenDetails);
      expect(
        Array.map(requests, (request) => [
          request.url,
          request.headers.get("authorization"),
        ]),
      ).toEqual([
        ["https://api.convex.dev/v1/token_details", "Bearer test-only-token"],
        ["https://api.convex.dev/v1/token_details", "Bearer test-only-token"],
      ]);
    }),
);
