import { FunctionSpec, Ref } from "@confect/core";
import * as WebSocketClient from "@confect/js/WebSocketClient";
import { Command, PaginatedQuery, Query } from "@confect/ui";
import { expect, layer } from "@effect/vitest";
import * as LocalBackend from "confect-local-backend/LocalBackend";
import refs from "confect-local-backend/refs";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command_ from "effect/ui/Command";
import * as TestQuery from "effect/ui/testing/TestQuery";

const echoQuery = Ref.make(
  "clients",
  FunctionSpec.publicQuery({
    name: "echoQuery",
    args: () => ({ value: Schema.FiniteFromString }),
    returns: () => Schema.FiniteFromString,
  }),
);
const echoMutation = Ref.make(
  "clients",
  FunctionSpec.publicMutation({
    name: "echoMutation",
    args: () => ({
      value: Schema.FiniteFromString,
      failure: Schema.optionalKey(Schema.Literal("unknown")),
    }),
    returns: () => Schema.FiniteFromString,
  }),
);
const args = { value: 1 };
class Read extends Query.Service<Read>()("clients/read", echoQuery) {}
class Add extends Command.Mutation<Add>()("clients/add", echoMutation, {
  optimisticUpdate: ({ value }) => [
    Read.patch(args, (current) => current + value),
  ],
}) {}

const pagination = refs.public.groups.pagination;
class Small extends PaginatedQuery.Service<Small>()(
  "pages/small",
  pagination.list,
  { numItems: 2 },
) {}
class Large extends PaginatedQuery.Service<Large>()(
  "pages/large",
  pagination.list,
  { numItems: 3 },
) {}
class Insert extends Command.Mutation<Insert>()(
  "pages/insert",
  pagination.insert,
  {
    optimisticUpdate: ({ caseId }) => [
      Small.patchItems((items, page) =>
        page.caseId === caseId && page.paginationOpts.cursor === null
          ? [5, ...items]
          : items,
      ),
    ],
  },
) {}

class MutationGate extends Context.Service<
  MutationGate,
  { readonly release: Effect.Effect<void> }
>()("@confect/ui/test/local-backend/Command.test/MutationGate") {}

const clientLayer = Layer.unwrap(
  Effect.gen(function* () {
    const { client } = yield* LocalBackend.LocalBackend;
    const pending = yield* Queue.unbounded<() => void>();
    class GatedSocket extends WebSocket {
      override send(data: string) {
        if (
          typeof data === "string" &&
          String.includes('"type":"Mutation"')(data) &&
          !String.includes("groups/pagination:seed")(data)
        ) {
          Queue.offerUnsafe(pending, () => super.send(data));
        } else {
          super.send(data);
        }
      }
    }
    return Layer.merge(
      WebSocketClient.layer(client.url, {
        logger: false,
        webSocketConstructor: GatedSocket,
      }),
      Layer.succeed(MutationGate, {
        release: Queue.take(pending).pipe(Effect.map((send) => send())),
      }),
    );
  }),
);

const services = Layer.mergeAll(
  Read.layer,
  Add.layer,
  Small.layer,
  Large.layer,
  Insert.layer,
  TestQuery.layer(),
).pipe(Layer.provideMerge(clientLayer));

const outcome = Command_.match({
  onSuccess: () => true,
  onFailure: () => false,
});

layer(LocalBackend.layer, {
  excludeTestServices: true,
  timeout: "120 seconds",
})("Commands against Convex", (backendIt) => {
  backendIt.layer(services, { buildPerTest: true })((it) => {
    it.effect(
      "reconciles each prediction on the shared client even for no-ops and failures",
      () =>
        Effect.gen(function* () {
          const { release } = yield* MutationGate;
          const client = yield* WebSocketClient.WebSocketClient;
          const values = yield* Queue.unbounded<number>();
          yield* Read.changes(args).pipe(
            Stream.filter(AsyncResult.isSuccess),
            Stream.runForEach(({ value }) => Queue.offer(values, value)),
            Effect.forkScoped,
          );
          const check = (expected: number) =>
            Effect.gen(function* () {
              const value = yield* Queue.take(values);
              const shared = yield* client.query(echoQuery, args);
              expect(value).toBe(expected);
              expect(shared).toBe(expected);
            });
          yield* check(1);
          const first = yield* Add.make({ value: 10 })
            .pipe(outcome)
            .effect.pipe(Effect.forkScoped);
          yield* check(11);
          const second = yield* Add.make({ value: 20, failure: "unknown" })
            .pipe(outcome)
            .effect.pipe(Effect.forkScoped);
          yield* check(31);
          yield* release;
          const succeeded = yield* Fiber.join(first);
          expect(succeeded).toBe(true);
          yield* check(21);
          yield* release;
          const rejected = yield* Fiber.join(second);
          expect(rejected).toBe(false);
          yield* check(1);
          const fetches = yield* TestQuery.fetches;
          expect(fetches).toHaveLength(1);
        }),
    );

    it.effect(
      "patches all overlapping first pages without changing their boundaries",
      () =>
        Effect.gen(function* () {
          const { release } = yield* MutationGate;
          const client = yield* WebSocketClient.WebSocketClient;
          const caseId = "optimistic-pages";
          yield* client.mutation(pagination.seed, {
            caseId,
            ranks: [10, 20, 30, 40],
          });
          const first = {
            caseId,
            paginationOpts: PaginatedQuery.range(PaginatedQuery.first),
          };
          const small = yield* Small.get(first);
          const large = yield* Large.get(first);
          const pending = yield* Insert.make({ caseId, ranks: [] })
            .pipe(outcome)
            .effect.pipe(Effect.forkScoped);
          const check = <R>(
            stream: Stream.Stream<
              AsyncResult.AsyncResult<
                PaginatedQuery.Page<number>,
                PaginatedQuery.Error<typeof pagination.list>
              >,
              never,
              R
            >,
            before: PaginatedQuery.Page<number>,
            predicted: boolean,
          ) =>
            stream.pipe(
              Stream.filter(AsyncResult.isSuccess),
              Stream.filter(
                ({ value }) => (value.items[0] === 5) === predicted,
              ),
              Stream.runHead,
              Effect.map(Option.getOrThrow),
              Effect.tap(({ value }) =>
                Effect.sync(() =>
                  expect(value).toEqual(
                    predicted
                      ? { ...before, items: [5, ...before.items] }
                      : before,
                  ),
                ),
              ),
            );
          yield* check(Small.changes(first), small, true);
          yield* check(Large.changes(first), large, true);
          yield* release;
          const succeeded = yield* Fiber.join(pending);
          expect(succeeded).toBe(true);
          yield* check(Small.changes(first), small, false);
          yield* check(Large.changes(first), large, false);
        }),
    );
  });
});
