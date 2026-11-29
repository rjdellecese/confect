import { expect, expectTypeOf, layer, test } from "@effect/vitest";
import type * as WebSocketClient from "@confect/js/WebSocketClient";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Client from "@confect/foldkit/Client";
import * as TestClient from "./TestClient";

test("preserves the WebSocket client's authentication callback requirements", () => {
  expectTypeOf<Client.Client["setAuth"]>().toEqualTypeOf<
    WebSocketClient.WebSocketClient["setAuth"]
  >();
});

layer(TestClient.layer, { buildPerTest: true })("Client", (it) => {
  it.effect(
    "allocates consecutive pagination ids independently per client",
    () =>
      Effect.gen(function* () {
        const transport = yield* TestClient.TestClient;
        const first = yield* Client.make(transport);
        const second = yield* Client.make(transport);
        const ids = yield* Effect.all(
          [
            first.resolvePaginationId(Option.none()),
            first.resolvePaginationId(Option.none()),
            second.resolvePaginationId(Option.none()),
            first.resolvePaginationId(Option.none()),
          ],
          { concurrency: 1 },
        );
        expect(ids).toEqual([1, 2, 1, 3]);
      }),
  );

  it.effect("reserves restored pagination ids before allocating new ones", () =>
    Effect.gen(function* () {
      const client = yield* Client.Client;
      const ids = yield* Effect.all(
        [
          client.resolvePaginationId(Option.some(42)),
          client.resolvePaginationId(Option.none()),
          client.resolvePaginationId(Option.some(7)),
          client.resolvePaginationId(Option.none()),
        ],
        { concurrency: 1 },
      );
      expect(ids).toEqual([42, 43, 7, 44]);
    }),
  );
});
