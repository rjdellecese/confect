import * as Number from "effect/Number";
import { FunctionSpec, Ref } from "@confect/core";
import { cleanup, renderHook } from "@testing-library/react";
import { runInNewContext } from "node:vm";
import { ConvexError } from "convex/values";
import type { Value } from "convex/values";
import type { FunctionReference } from "convex/server";
import type { useQueries } from "convex/react";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type {
  InvokeReturn,
  OptimisticLocalStore,
  OptimisticUpdate,
  PaginatedQueryArgs,
  PaginatedQueryItem,
  PaginatedQueryResult as Paginated,
  ReactMutation,
  UsePaginatedQueryArgs,
} from "@confect/react";
import type {
  OptimisticUpdate as ConvexOptimisticUpdate,
  OptimisticLocalStore as NativeStore,
} from "convex/browser";
import * as Leaf from "@confect/react/OptimisticLocalStore";
import { createRequire } from "node:module";
import { expectTypeOf } from "expect-type";
import { Assert, Test, Spy } from "effect/testing";
import assert from "node:assert/strict";
import type * as ConvexMocks from "./convexMocks";

const user = (
  partial: Partial<{
    results: Array<unknown>;
    status: string;
    isLoading: boolean;
    loadMore: (numItems: number) => void;
    error: unknown;
  }>,
) => ({
  user: {
    results: [],
    status: "CanLoadMore",
    isLoading: false,
    loadMore: Spy.make<[numItems: number]>(),
    ...partial,
  },
});

type WireCall = (args: Record<string, Value>) => Promise<Value>;

class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  id: Schema.String,
}) {}

const queryWithError = Ref.make(
  "notes",
  FunctionSpec.publicQuery({
    name: "getOrFail",
    args: () => ({ id: Schema.String }),
    returns: () => Schema.Struct({ text: Schema.String }),
    error: () => NotFound,
  }),
);

const queryNoError = Ref.make(
  "notes",
  FunctionSpec.publicQuery({
    name: "list",
    returns: () => Schema.Array(Schema.Struct({ text: Schema.String })),
  }),
);

const mutationWithError = Ref.make(
  "notes",
  FunctionSpec.publicMutation({
    name: "deleteOrFail",
    args: () => ({ id: Schema.String }),
    returns: () => Schema.Null,
    error: () => NotFound,
  }),
);

const mutationNoError = Ref.make(
  "notes",
  FunctionSpec.publicMutation({
    name: "insert",
    args: () => ({ text: Schema.String }),
    returns: () => Schema.String,
  }),
);

const actionWithError = Ref.make(
  "tasks",
  FunctionSpec.publicAction({
    name: "runOrFail",
    args: () => ({ id: Schema.String }),
    returns: () => Schema.Null,
    error: () => NotFound,
  }),
);

const actionNoError = Ref.make(
  "tasks",
  FunctionSpec.publicAction({
    name: "ping",
    returns: () => Schema.String,
  }),
);

const foreignError = () => {
  const error: unknown = runInNewContext('new Error("foreign failure")');
  Assert.ok(Error.isError(error));
  return error;
};

const promiseUpdate: (
  store: OptimisticLocalStore.OptimisticLocalStore,
  args: Ref.Args<typeof mutationNoError>,
) => Promise<void> = () => Promise.resolve();

const checkPromiseCallbacks = (
  mutation: ReactMutation<typeof mutationNoError>,
) => {
  // @ts-expect-error Optimistic callbacks must be synchronous.
  // oxlint-disable-next-line effecttsgo/async-function -- Regression coverage must exercise an async callback.
  mutation.withOptimisticUpdate(async () => {});
  // @ts-expect-error Returning a promise without async is also invalid.
  mutation.withOptimisticUpdate(() => Promise.resolve("note-1"));

  // @ts-expect-error Explicit promise return types must also be rejected.
  mutation.withOptimisticUpdate(promiseUpdate);

  const configured = mutation.withOptimisticUpdate(() => {});
  // @ts-expect-error Configured handles retain the synchronous constraint.
  configured.withOptimisticUpdate(promiseUpdate);
};

const synchronousUpdate: OptimisticUpdate<typeof mutationNoError> = (
  store,
  args,
) => {
  expectTypeOf(
    store,
  ).toEqualTypeOf<OptimisticLocalStore.OptimisticLocalStore>();
  expectTypeOf(args).toEqualTypeOf<{ readonly text: string }>();
};

const checkSynchronousCallbacks = (
  mutation: ReactMutation<typeof mutationNoError>,
) => {
  const configured = mutation.withOptimisticUpdate(synchronousUpdate);
  expectTypeOf(configured).toEqualTypeOf<
    ReactMutation<typeof mutationNoError>
  >();
  expectTypeOf(configured({ text: "hi" })).toEqualTypeOf<Promise<string>>();
  mutation.withOptimisticUpdate(() => undefined);
  mutation.withOptimisticUpdate((_store, args) => args.text.length);
};

let responses: {
  queries?: { query?: Value | Error | undefined };
  mutation?: WireCall;
  action?: WireCall;
  paginated?: ReturnType<typeof user>;
} = {};
const useConvexQueriesMock = Spy.make<typeof useQueries>(() =>
  Assert.present(responses.queries),
);
const useConvexPaginatedQueryInternalMock = Spy.make(
  (
    _query: FunctionReference<"query">,
    _args: Record<string, Value> | "skip",
    _options: { initialNumItems: number },
    _throwOnError: boolean,
  ) => responses.paginated,
);
const { mockConvexReact } = createRequire(import.meta.url)(
  "./convexMocks.ts",
) as typeof ConvexMocks;
mockConvexReact({
  useQueries: useConvexQueriesMock,
  useMutation: () => responses.mutation,
  useAction: () => responses.action,
  usePaginatedQueryInternal: useConvexPaginatedQueryInternalMock,
});
const {
  PaginatedQueryResult,
  QueryResult,
  insertAtTop,
  insertAtBottomIfLoaded,
  insertAtPosition,
  optimisticallyUpdateValueInPaginatedQuery,
  useAction,
  useMutation,
  usePaginatedQuery,
  useQuery,
} = await import("@confect/react");

export default Test.root("index")(function* () {
  yield* Test.beforeEach(
    Effect.sync(() => {
      responses = {};
      Spy.clear(useConvexQueriesMock);
      Spy.clear(useConvexPaginatedQueryInternalMock);
    }),
  );
  yield* Test.afterEach(Effect.sync(cleanup));
  yield* Test.suite("useQuery")(function* () {
    yield* Test.fn("decodes a declared ConvexError from another realm")(() => {
      const error = Object.assign(foreignError(), {
        [Symbol.for("ConvexError")]: true,
        data: { _tag: "NotFound", id: "abc" },
      });
      Assert.notInstanceOf(error, Error);
      responses.queries = { query: error };

      const { result } = renderHook(() =>
        useQuery(queryWithError, { id: "abc" }),
      );

      Assert.ok(QueryResult.isFailure(result.current));
      Assert.instanceOf(result.current.error, NotFound);
      Assert.strictEquals(result.current.error.id, "abc");
    });

    for (const kind of ["ConvexError", "Error"]) {
      yield* Test.fn(`rethrows an undeclared foreign ${kind} unchanged`)(() => {
        const error =
          kind === "ConvexError"
            ? Object.assign(foreignError(), {
                [Symbol.for("ConvexError")]: true,
                data: { _tag: "Other" },
              })
            : foreignError();
        Assert.notInstanceOf(error, Error);
        responses.queries = { query: error };

        const thrown = Result.try(() =>
          renderHook(() => useQuery(queryWithError, { id: "abc" })),
        ).pipe(Result.flip, Result.getOrThrow);
        Assert.strictEquals(thrown, error);
      });
    }

    yield* Test.fn("decodes an error-shaped Convex record as a success")(() => {
      responses.queries = {
        query: {
          name: "ConvexError",
          message: "ordinary data",
          data: { _tag: "NotFound", id: "abc" },
          text: "hello",
        },
      };

      const { result } = renderHook(() =>
        useQuery(queryWithError, { id: "abc" }),
      );

      Assert.equals(result.current, QueryResult.succeed({ text: "hello" }));
    });

    yield* Test.fn("rethrows a non-ConvexError as a defect")(() => {
      const transportError = new Error("network down");
      responses.queries = { query: transportError };

      Assert.strictEquals(
        Assert.throws(() =>
          renderHook(() => useQuery(queryWithError, { id: "abc" })),
        ),
        transportError,
      );
    });

    yield* Test.fn("rethrows a ConvexError from a ref without an error schema")(
      () => {
        const convexError = new ConvexError({ _tag: "Anything", id: "abc" });
        responses.queries = { query: convexError };

        Assert.strictEquals(
          Assert.throws(() => renderHook(() => useQuery(queryNoError, {}))),
          convexError,
        );
      },
    );

    yield* Test.fn(
      "`skip` on a query with required args returns Loading with skipped true",
    )(() => {
      responses.queries = {};

      const { result } = renderHook(() => useQuery(queryWithError, "skip"));

      Assert.ok(QueryResult.isLoading(result.current));
      Assert.isTrue(result.current.skipped);
      Assert.equals(Spy.args(useConvexQueriesMock).at(-1), [{}]);
    });

    yield* Test.fn(
      "reuses a decoded success until the convex result identity changes",
    )(() => {
      responses.queries = { query: [{ text: "hello" }] };
      const { result, rerender } = renderHook(() => useQuery(queryNoError, {}));
      const first = result.current;
      Assert.ok(QueryResult.isSuccess(first));
      Assert.equals(first.value, [{ text: "hello" }]);

      const requests = Spy.args(useConvexQueriesMock).at(-1)?.[0];
      Assert.equals(requests, {
        query: { query: Ref.getFunctionReference(queryNoError), args: {} },
      });
      rerender();
      Assert.strictEquals(Spy.args(useConvexQueriesMock).at(-1)?.[0], requests);
      Assert.strictEquals(result.current, first);

      responses.queries = { query: [{ text: "hello" }] };
      rerender();
      Assert.notStrictEquals(result.current, first);
      Assert.ok(QueryResult.isSuccess(result.current));
      Assert.equals(result.current.value, first.value);
    });

    yield* Test.fn(
      "preserves Failure identity across rerenders for an unchanged ConvexError",
    )(() => {
      const convexError = new ConvexError({ _tag: "NotFound", id: "abc" });
      responses.queries = { query: convexError };

      const { result, rerender } = renderHook(() =>
        useQuery(queryWithError, { id: "abc" }),
      );
      const first = result.current;
      Assert.ok(QueryResult.isFailure(first));
      Assert.instanceOf(first.error, NotFound);
      Assert.strictEquals(first.error.id, "abc");

      rerender();

      Assert.strictEquals(result.current, first);
    });

    yield* Test.fn(
      "resubscribes with changed arguments and recovers from a declared error",
    )(() => {
      responses.queries = {
        query: new ConvexError({ _tag: "NotFound", id: "missing" }),
      };
      const { result, rerender } = renderHook(
        ({ id }) => useQuery(queryWithError, { id }),
        { initialProps: { id: "missing" } },
      );
      const first = result.current;
      Assert.ok(QueryResult.isFailure(first));
      Assert.strictEquals(first.error.id, "missing");

      responses.queries = { query: { text: "found" } };
      rerender({ id: "present" });
      Assert.equals(Spy.args(useConvexQueriesMock).at(-1), [
        {
          query: {
            query: Ref.getFunctionReference(queryWithError),
            args: { id: "present" },
          },
        },
      ]);
      Assert.equals(result.current, QueryResult.succeed({ text: "found" }));
    });

    yield* Test.fn(
      "produces a new Loading when `skipped` changes while convex returns undefined",
    )(() => {
      responses.queries = {};

      const { result, rerender } = renderHook(
        ({ args }: { args: Record<string, never> | "skip" }) =>
          useQuery(queryNoError, args),
        { initialProps: { args: {} } },
      );
      const first = result.current;
      Assert.ok(QueryResult.isLoading(first));
      Assert.isFalse(first.skipped);

      rerender({ args: {} });
      Assert.strictEquals(result.current, first);

      rerender({ args: "skip" });

      Assert.notStrictEquals(result.current, first);
      Assert.ok(QueryResult.isLoading(result.current));
      Assert.isTrue(result.current.skipped);
      Assert.equals(Spy.args(useConvexQueriesMock).at(-1), [{}]);
    });
  });

  yield* Test.suite("useMutation")(function* () {
    yield* Test.fn(
      "rejects inferred and explicitly typed promise-returning optimistic callbacks",
    )(() => {
      Assert.defined(checkPromiseCallbacks);
    });

    yield* Test.fn(
      "preserves synchronous callback forms and callable handle types",
    )(() => {
      Assert.defined(checkSynchronousCallbacks);
    });

    yield* Test.test(
      "attaches a synchronous update with decoded args and store values",
    )(function* () {
      const mutation = Ref.make(
        "counts",
        FunctionSpec.publicMutation({
          name: "increment",
          args: () => ({ count: Schema.FiniteFromString }),
          returns: () => Schema.FiniteFromString,
        }),
      );
      const query = Ref.make(
        "counts",
        FunctionSpec.publicQuery({
          name: "get",
          args: () => ({ count: Schema.FiniteFromString }),
          returns: () => Schema.FiniteFromString,
        }),
      );
      const encodedArgs = { count: "41" };
      const args = { count: 41 };
      const setQuery = Spy.make<Parameters<NativeStore["setQuery"]>>();
      const getQuery = Spy.make<NativeStore["getQuery"]>(() => "41");
      const store: NativeStore = {
        getQuery,
        getAllQueries: () => [],
        setQuery,
      };
      const next = Object.assign(
        Spy.make<WireCall>(() => Promise.resolve("42")),
        {
          withOptimisticUpdate:
            Spy.make<[update: ConvexOptimisticUpdate<{ count: string }>]>(),
        },
      );
      const attach = Spy.make(
        (_update: ConvexOptimisticUpdate<{ count: string }>) => next,
      );
      const original = Object.assign(
        Spy.make<WireCall>(() => Promise.resolve(null)),
        {
          withOptimisticUpdate: attach,
        },
      );
      responses.mutation = original;
      const { result } = renderHook(() => useMutation(mutation));
      const update = Spy.make<OptimisticUpdate<typeof mutation>>(
        (localStore, decodedArgs) => {
          Assert.equals(decodedArgs, args);
          const value = localStore.getQuery(query, decodedArgs);
          Assert.equals(value, Option.some(41));
          localStore.setQuery(
            query,
            decodedArgs,
            Option.map(value, Number.increment),
          );
        },
      );
      const configured = result.current.withOptimisticUpdate(
        (localStore, decodedArgs) => {
          expectTypeOf(decodedArgs).toEqualTypeOf<{
            readonly count: number;
          }>();
          update(localStore, decodedArgs);
        },
      );
      Assert.notStrictEquals(configured, result.current);
      Assert.isTrue("withOptimisticUpdate" in configured);
      Assert.strictEquals(Spy.calls(update).length, 0);
      const wrappedUpdate = Spy.args(attach)[0]?.[0];
      Assert.ok(wrappedUpdate !== undefined);
      wrappedUpdate(store, encodedArgs);
      Assert.strictEquals(Spy.calls(update).length, 1);
      Assert.contains(Spy.args(getQuery), [
        Ref.getFunctionReference(query),
        encodedArgs,
      ]);
      Assert.contains(Spy.args(setQuery), [
        Ref.getFunctionReference(query),
        encodedArgs,
        "42",
      ]);
      const value = yield* Effect.promise(() => configured(args));
      Assert.strictEquals(value, 42);
      Assert.contains(Spy.args(next), [encodedArgs]);
      Assert.strictEquals(Spy.calls(original).length, 0);
      Assert.equals(args, { count: 41 });
      Assert.equals(encodedArgs, { count: "41" });
    });

    yield* Test.fn("InvokeReturn is Promise<A> without an error schema")(() => {
      expectTypeOf<InvokeReturn<typeof mutationNoError>>().toEqualTypeOf<
        Promise<string>
      >();
      expectTypeOf<InvokeReturn<typeof mutationWithError>>().toEqualTypeOf<
        Promise<Result.Result<null, NotFound>>
      >();
    });

    yield* Test.test(
      "resolves directly to the decoded result without an error schema",
    )(function* () {
      responses.mutation = () => Promise.resolve("note-1");

      const { result } = renderHook(() => useMutation(mutationNoError));
      Assert.strictEquals(
        yield* Effect.promise(() => result.current({ text: "hi" })),
        "note-1",
      );
    });

    yield* Test.test(
      "resolves to Result.Success when the ref declares an error schema",
    )(function* () {
      responses.mutation = () => Promise.resolve(null);

      const { result } = renderHook(() => useMutation(mutationWithError));
      assert.deepStrictEqual(
        yield* Effect.promise(() => result.current({ id: "abc" })),
        Result.succeed(null),
      );
    });

    yield* Test.test(
      "resolves to Result.Failure with the decoded declared error",
    )(function* () {
      responses.mutation = () =>
        Promise.reject(new ConvexError({ _tag: "NotFound", id: "abc" }));

      const { result } = renderHook(() => useMutation(mutationWithError));
      assert.deepStrictEqual(
        yield* Effect.promise(() => result.current({ id: "abc" })),
        Result.fail(NotFound.make({ id: "abc" })),
      );
    });

    yield* Test.fn("rejects with the original transport error")(() => {
      const transportError = new Error("network down");
      responses.mutation = () => Promise.reject(transportError);

      const { result } = renderHook(() => useMutation(mutationNoError));
      return assert.rejects(
        result.current({ text: "hi" }),
        (error: unknown) => error === transportError,
      );
    });

    yield* Test.fn(
      "rejects with the original ConvexError for a ref without an error schema",
    )(() => {
      const convexError = new ConvexError({ _tag: "Anything", id: "abc" });
      responses.mutation = () => Promise.reject(convexError);

      const { result } = renderHook(() => useMutation(mutationNoError));
      return assert.rejects(
        result.current({ text: "hi" }),
        (error: unknown) => error === convexError,
      );
    });

    yield* Test.fn("preserves callback identity across rerenders")(() => {
      const inner = Spy.make<WireCall>(() => Promise.resolve("note-1"));
      responses.mutation = inner;

      const { result, rerender } = renderHook(() =>
        useMutation(mutationNoError),
      );
      const first = result.current;

      rerender();

      Assert.strictEquals(result.current, first);
    });
  });

  yield* Test.suite("useAction")(function* () {
    yield* Test.fn("InvokeReturn is Promise<A> without an error schema")(() => {
      expectTypeOf<InvokeReturn<typeof actionNoError>>().toEqualTypeOf<
        Promise<string>
      >();
      expectTypeOf<InvokeReturn<typeof actionWithError>>().toEqualTypeOf<
        Promise<Result.Result<null, NotFound>>
      >();
    });

    yield* Test.test(
      "resolves directly to the decoded result without an error schema",
    )(function* () {
      responses.action = () => Promise.resolve("pong");

      const { result } = renderHook(() => useAction(actionNoError));
      Assert.strictEquals(
        yield* Effect.promise(() => result.current({})),
        "pong",
      );
    });

    yield* Test.test(
      "resolves to Result.Success when the ref declares an error schema",
    )(function* () {
      responses.action = () => Promise.resolve(null);

      const { result } = renderHook(() => useAction(actionWithError));
      assert.deepStrictEqual(
        yield* Effect.promise(() => result.current({ id: "abc" })),
        Result.succeed(null),
      );
    });

    yield* Test.test(
      "resolves to Result.Failure with the decoded declared error",
    )(function* () {
      responses.action = () =>
        Promise.reject(new ConvexError({ _tag: "NotFound", id: "abc" }));

      const { result } = renderHook(() => useAction(actionWithError));
      assert.deepStrictEqual(
        yield* Effect.promise(() => result.current({ id: "abc" })),
        Result.fail(NotFound.make({ id: "abc" })),
      );
    });

    yield* Test.fn("rejects with the original transport error")(() => {
      const transportError = new Error("network down");
      responses.action = () => Promise.reject(transportError);

      const { result } = renderHook(() => useAction(actionNoError));
      return assert.rejects(
        result.current({}),
        (error: unknown) => error === transportError,
      );
    });

    yield* Test.fn("preserves callback identity across rerenders")(() => {
      const inner = Spy.make<WireCall>(() => Promise.resolve("pong"));
      responses.action = inner;

      const { result, rerender } = renderHook(() => useAction(actionNoError));
      const first = result.current;

      rerender();

      Assert.strictEquals(result.current, first);
    });
  });

  yield* Test.suite("usePaginatedQuery")(function* () {
    const paginatedDoc = Schema.Struct({ value: Schema.FiniteFromString });

    const paginatedQuery = Ref.make(
      "notes",
      FunctionSpec.publicPaginatedQuery({
        name: "listPaginated",
        args: () => ({ count: Schema.FiniteFromString }),
        item: () => paginatedDoc,
      }),
    );

    const paginatedQueryNoExtraArgs = Ref.make(
      "notes",
      FunctionSpec.publicPaginatedQuery({
        name: "listAllPaginated",
        item: () => paginatedDoc,
      }),
    );

    class PaginationFailed extends Schema.TaggedError<PaginationFailed>()(
      "PaginationFailed",
      { reason: Schema.String },
    ) {}

    const paginatedQueryWithError = Ref.make(
      "notes",
      FunctionSpec.publicPaginatedQuery({
        name: "listPaginatedOrFail",
        item: () => paginatedDoc,
        error: () => PaginationFailed,
      }),
    );

    yield* Test.fn(
      "encodes args via the user-args schema and disables throwOnError",
    )(() => {
      responses.paginated = user({});

      renderHook(() =>
        usePaginatedQuery(
          paginatedQuery,
          { count: 42 },
          { initialNumItems: 10 },
        ),
      );

      Assert.equals(Spy.args(useConvexPaginatedQueryInternalMock).at(-1), [
        Ref.getFunctionReference(paginatedQuery),
        { count: "42" },
        { initialNumItems: 10 },
        false,
      ]);
    });

    yield* Test.fn("passes `skip` through and reports it on LoadingFirstPage")(
      () => {
        responses.paginated = user({
          status: "LoadingFirstPage",
          isLoading: true,
        });

        const { result } = renderHook(() =>
          usePaginatedQuery(paginatedQuery, "skip", { initialNumItems: 10 }),
        );

        Assert.equals(Spy.args(useConvexPaginatedQueryInternalMock).at(-1), [
          Ref.getFunctionReference(paginatedQuery),
          "skip",
          { initialNumItems: 10 },
          false,
        ]);
        Assert.ok(PaginatedQueryResult.isLoadingFirstPage(result.current));
        Assert.isTrue(result.current.skipped);
        Assert.isTrue(result.current.isLoading);
        Assert.equals(result.current.results, []);
      },
    );

    yield* Test.fn("decodes the results via the ref's item schema")(() => {
      responses.paginated = user({ results: [{ value: "1" }, { value: "2" }] });

      const { result } = renderHook(() =>
        usePaginatedQuery(
          paginatedQueryNoExtraArgs,
          {},
          { initialNumItems: 10 },
        ),
      );

      Assert.ok(PaginatedQueryResult.isCanLoadMore(result.current));
      Assert.equals(result.current.results, [{ value: 1 }, { value: 2 }]);
    });

    for (const [status, isLoading] of [
      ["LoadingFirstPage", true],
      ["LoadingMore", true],
      ["CanLoadMore", false],
      ["Exhausted", false],
    ] as const) {
      yield* Test.fn(`maps status ${status} to its variant`)(() => {
        responses.paginated = user({
          status,
          isLoading,
          results: [{ value: "1" }],
        });

        const { result } = renderHook(() =>
          usePaginatedQuery(
            paginatedQueryNoExtraArgs,
            {},
            { initialNumItems: 10 },
          ),
        );

        Assert.strictEquals(result.current._tag, status);
        Assert.ok(!PaginatedQueryResult.isFailure(result.current));
        Assert.strictEquals(result.current.isLoading, isLoading);
      });
    }

    for (const [status, carriesLoadMore] of [
      ["LoadingFirstPage", false],
      ["LoadingMore", false],
      ["CanLoadMore", true],
      ["Exhausted", false],
      ["Error", false],
    ] as const) {
      yield* Test.fn(
        `carries convex's loadMore on ${status}: ${carriesLoadMore}`,
      )(() => {
        const loadMore = Spy.make<[numItems: number]>();
        responses.paginated = user({
          status,
          results: [{ value: "1" }],
          loadMore,
          error: new ConvexError({ _tag: "PaginationFailed", reason: "oops" }),
        });

        const { result } = renderHook(() =>
          usePaginatedQuery(
            paginatedQueryWithError,
            {},
            { initialNumItems: 10 },
          ),
        );

        Assert.strictEquals("loadMore" in result.current, carriesLoadMore);
        Assert.strictEquals(
          PaginatedQueryResult.isCanLoadMore(result.current)
            ? result.current.loadMore
            : undefined,
          carriesLoadMore ? loadMore : undefined,
        );
      });
    }

    yield* Test.fn(
      "preserves result identity across rerenders for an unchanged convex result",
    )(() => {
      responses.paginated = user({ results: [{ value: "1" }] });

      const { result, rerender } = renderHook(() =>
        usePaginatedQuery(
          paginatedQueryNoExtraArgs,
          {},
          { initialNumItems: 10 },
        ),
      );
      const first = result.current;

      rerender();

      Assert.strictEquals(result.current, first);
      Assert.ok(!PaginatedQueryResult.isFailure(result.current));
      Assert.ok(!PaginatedQueryResult.isFailure(first));
      Assert.strictEquals(result.current.results, first.results);
    });

    yield* Test.fn(
      "produces new results when the convex results identity changes",
    )(() => {
      responses.paginated = user({ results: [{ value: "1" }] });

      const { result, rerender } = renderHook(() =>
        usePaginatedQuery(
          paginatedQueryNoExtraArgs,
          {},
          { initialNumItems: 10 },
        ),
      );
      const first = result.current;

      responses.paginated = user({ results: [{ value: "1" }, { value: "2" }] });
      rerender();

      Assert.notStrictEquals(result.current, first);
      Assert.ok(!PaginatedQueryResult.isFailure(result.current));
      Assert.equals(result.current.results, [{ value: 1 }, { value: 2 }]);
    });

    for (const { page, results, expected } of [
      { page: "first", results: [], expected: [] },
      {
        page: "later",
        results: [{ value: "1" }, { value: "2" }],
        expected: [{ value: 1 }, { value: 2 }],
      },
    ]) {
      yield* Test.fn(
        `decodes a declared error on the ${page} page and keeps loaded items`,
      )(() => {
        responses.paginated = user({
          status: "Error",
          results,
          error: new ConvexError({ _tag: "PaginationFailed", reason: "oops" }),
        });

        const { result } = renderHook(() =>
          usePaginatedQuery(
            paginatedQueryWithError,
            {},
            { initialNumItems: 10 },
          ),
        );

        Assert.ok(PaginatedQueryResult.isFailure(result.current));
        Assert.equals(result.current.results, expected);
        Assert.instanceOf(result.current.error, PaginationFailed);
        Assert.strictEquals(result.current.error.reason, "oops");
      });
    }

    yield* Test.fn("throws a ConvexError from a ref without an error schema")(
      () => {
        const convexError = new ConvexError({ code: "ERR" });
        responses.paginated = user({ status: "Error", error: convexError });

        Assert.strictEquals(
          Assert.throws(() =>
            renderHook(() =>
              usePaginatedQuery(
                paginatedQueryNoExtraArgs,
                {},
                { initialNumItems: 10 },
              ),
            ),
          ),
          convexError,
        );
      },
    );

    yield* Test.fn("throws a non-ConvexError unchanged")(() => {
      const transportError = new Error("network down");
      responses.paginated = user({ status: "Error", error: transportError });

      Assert.strictEquals(
        Assert.throws(() =>
          renderHook(() =>
            usePaginatedQuery(
              paginatedQueryWithError,
              {},
              { initialNumItems: 10 },
            ),
          ),
        ),
        transportError,
      );
    });

    yield* Test.fn(
      "throws the original ConvexError when it does not match the error schema",
    )(() => {
      // Convex raises its own `ConvexError`s, which never match a user-declared
      // error schema. The original must survive rather than being replaced by a
      // decode failure.
      const systemError = new ConvexError({
        isConvexSystemError: true,
        paginationError: "InvalidCursor",
      });
      responses.paginated = user({ status: "Error", error: systemError });

      Assert.strictEquals(
        Assert.throws(() =>
          renderHook(() =>
            usePaginatedQuery(
              paginatedQueryWithError,
              {},
              { initialNumItems: 10 },
            ),
          ),
        ),
        systemError,
      );
    });

    yield* Test.suite("types")(function* () {
      yield* Test.fn("the result type carries the item and error types")(() => {
        responses.paginated = user({});

        const { result } = renderHook(() =>
          usePaginatedQuery(
            paginatedQueryWithError,
            {},
            { initialNumItems: 10 },
          ),
        );

        expectTypeOf(result.current).toEqualTypeOf<
          Paginated.PaginatedQueryResult<
            { readonly value: number },
            PaginationFailed
          >
        >();
      });

      yield* Test.fn("the error type is never without an error schema")(() => {
        responses.paginated = user({});

        const { result } = renderHook(() =>
          usePaginatedQuery(
            paginatedQueryNoExtraArgs,
            {},
            { initialNumItems: 10 },
          ),
        );

        expectTypeOf(result.current).toEqualTypeOf<
          Paginated.PaginatedQueryResult<{ readonly value: number }>
        >();
      });
    });

    const useInvalidArgs = () =>
      usePaginatedQuery(
        paginatedQuery,
        {
          count: 42,
          // @ts-expect-error—paginationOpts is managed by the hook, not the caller
          paginationOpts: { numItems: 10, cursor: null },
        },
        { initialNumItems: 10 },
      );

    yield* Test.suite("UsePaginatedQueryArgs")(function* () {
      yield* Test.fn("accepts the user args, or `skip`")(() => {
        expectTypeOf<{ count: number }>().toExtend<
          UsePaginatedQueryArgs<typeof paginatedQuery>
        >();
        expectTypeOf<"skip">().toExtend<
          UsePaginatedQueryArgs<typeof paginatedQuery>
        >();
      });

      yield* Test.fn(
        "accepts only the empty object or `skip` when there are no user args",
      )(() => {
        expectTypeOf({}).toExtend<
          UsePaginatedQueryArgs<typeof paginatedQueryNoExtraArgs>
        >();
        expectTypeOf<"skip">().toExtend<
          UsePaginatedQueryArgs<typeof paginatedQueryNoExtraArgs>
        >();
        // `{} | "skip"` would absorb these; `Record<string, never> | "skip"`
        // rejects them.
        expectTypeOf<"skipp">().not.toExtend<
          UsePaginatedQueryArgs<typeof paginatedQueryNoExtraArgs>
        >();
        expectTypeOf<number>().not.toExtend<
          UsePaginatedQueryArgs<typeof paginatedQueryNoExtraArgs>
        >();
      });

      yield* Test.fn("rejects paginationOpts in an args literal")(() => {
        Assert.defined(useInvalidArgs);
      });
    });
  });

  yield* Test.suite("pagination type re-exports")(function* () {
    const query = Ref.make(
      "notes",
      FunctionSpec.publicPaginatedQuery({
        name: "list",
        args: () => ({
          count: Schema.FiniteFromString,
          label: Schema.optionalKey(Schema.String),
        }),
        item: () => Schema.Struct({ value: Schema.FiniteFromString }),
      }),
    );
    const noArgsQuery = Ref.make(
      "notes",
      FunctionSpec.publicPaginatedQuery({
        name: "all",
        item: () => Schema.Finite,
      }),
    );

    yield* Test.fn(
      "root re-exports preserve the decoded types and optional modifiers",
    )(() => {
      expectTypeOf<PaginatedQueryArgs<typeof query>>().toEqualTypeOf<{
        readonly count: number;
        readonly label?: string;
      }>();
      expectTypeOf<PaginatedQueryItem<typeof query>>().toEqualTypeOf<{
        readonly value: number;
      }>();
      expectTypeOf<PaginatedQueryArgs<typeof noArgsQuery>>().toEqualTypeOf<
        Record<string, never>
      >();
    });

    yield* Test.fn(
      "root and leaf helper exports retain the same functions and generic signatures",
    )(() => {
      expectTypeOf(Leaf.insertAtTop<typeof query>).toEqualTypeOf<
        typeof insertAtTop<typeof query>
      >();
      expectTypeOf(Leaf.insertAtBottomIfLoaded<typeof query>).toEqualTypeOf<
        typeof insertAtBottomIfLoaded<typeof query>
      >();
      expectTypeOf(Leaf.insertAtPosition<typeof query>).toEqualTypeOf<
        typeof insertAtPosition<typeof query>
      >();
      expectTypeOf(
        Leaf.optimisticallyUpdateValueInPaginatedQuery<typeof query>,
      ).toEqualTypeOf<
        typeof optimisticallyUpdateValueInPaginatedQuery<typeof query>
      >();
      Assert.strictEquals(Leaf.insertAtTop, insertAtTop);
      Assert.strictEquals(Leaf.insertAtBottomIfLoaded, insertAtBottomIfLoaded);
      Assert.strictEquals(Leaf.insertAtPosition, insertAtPosition);
      Assert.strictEquals(
        Leaf.optimisticallyUpdateValueInPaginatedQuery,
        optimisticallyUpdateValueInPaginatedQuery,
      );
    });
  });
});
