import * as Hash from "effect/Hash";
import * as QueryResult from "@confect/react/QueryResult";
import { expectTypeOf } from "expect-type";
import { Assert, Test } from "effect/testing";

export default Test.root("QueryResult")(function* () {
  yield* Test.suite("constructors")(function* () {
    yield* Test.fn("load sets Loading with skipped")(() => {
      const a = QueryResult.load(false);
      const b = QueryResult.load(true);

      Assert.strictEquals(a._tag, "Loading");
      Assert.isFalse(a.skipped);
      Assert.isTrue(b.skipped);
      Assert.isTrue(QueryResult.isLoading(a));
      Assert.isFalse(QueryResult.isSuccess(a));
      Assert.isFalse(QueryResult.isFailure(a));
    });

    yield* Test.fn("succeed sets Success with value")(() => {
      const r = QueryResult.succeed(42);

      Assert.strictEquals(r._tag, "Success");
      Assert.strictEquals(r.value, 42);
      Assert.isTrue(QueryResult.isSuccess(r));
    });

    yield* Test.fn("fail sets Failure with error")(() => {
      const err = new Error("boom");
      const r = QueryResult.fail(err);

      Assert.strictEquals(r._tag, "Failure");
      Assert.strictEquals(r.error, err);
      Assert.isTrue(QueryResult.isFailure(r));
    });
  });

  yield* Test.suite("isQueryResult")(function* () {
    yield* Test.fn("is true for values from constructors")(() => {
      Assert.isTrue(QueryResult.isQueryResult(QueryResult.load(false)));
      Assert.isTrue(QueryResult.isQueryResult(QueryResult.succeed(null)));
      Assert.isTrue(QueryResult.isQueryResult(QueryResult.fail("x")));
    });

    yield* Test.fn("is false for plain objects and other values")(() => {
      Assert.isFalse(
        QueryResult.isQueryResult({ _tag: "Loading", skipped: false }),
      );
      Assert.isFalse(QueryResult.isQueryResult({ _tag: "Success", value: 1 }));
      Assert.isFalse(QueryResult.isQueryResult(null));
      Assert.isFalse(QueryResult.isQueryResult(undefined));
    });
  });

  yield* Test.suite("Equal")(function* () {
    yield* Test.fn("compares same tag and payload")(() => {
      Assert.equals(QueryResult.load(false), QueryResult.load(false));
      Assert.notEquals(QueryResult.load(true), QueryResult.load(false));
      Assert.equals(QueryResult.succeed(1), QueryResult.succeed(1));
      Assert.notEquals(QueryResult.succeed(1), QueryResult.succeed(2));
      const err = { _tag: "NotFound", id: "a" };
      Assert.equals(QueryResult.fail(err), QueryResult.fail(err));
      Assert.notEquals(
        QueryResult.fail({ _tag: "NotFound", id: "b" }),
        QueryResult.fail(err),
      );
    });

    yield* Test.fn("differs across tags for same underlying bits")(() => {
      Assert.notEquals<QueryResult.QueryResult<1, never>>(
        QueryResult.load(false),
        QueryResult.succeed(1),
      );
    });
  });

  yield* Test.suite("Hash")(function* () {
    yield* Test.fn("is stable for equal QueryResults")(() => {
      const a = QueryResult.succeed(1);
      const b = QueryResult.succeed(1);
      Assert.equals(a, b);
      Assert.sameHash(a, b);
    });

    yield* Test.fn("differs for unequal variants")(() => {
      const a = QueryResult.load(false);
      const b = QueryResult.load(true);
      Assert.notStrictEquals(Hash.hash(a), Hash.hash(b));
    });
  });

  yield* Test.suite("pipe")(function* () {
    yield* Test.fn("threads through pipe")(() => {
      const r = QueryResult.succeed(2).pipe(
        QueryResult.match({
          onLoading: () => 0,
          onSuccess: (n) => n * 3,
        }),
      );
      Assert.strictEquals(r, 6);
    });
  });

  yield* Test.suite("match")(function* () {
    yield* Test.fn("data-first passes skipped, value, and error")(() => {
      Assert.isTrue(
        QueryResult.match(QueryResult.load(true), {
          onLoading: (skipped) => skipped,
          onSuccess: () => false,
        }),
      );

      Assert.strictEquals(
        QueryResult.match(QueryResult.succeed("ok"), {
          onLoading: () => "",
          onSuccess: (v) => v,
        }),
        "ok",
      );

      const err = new Error("e");
      Assert.strictEquals(
        QueryResult.match(QueryResult.fail(err), {
          onLoading: () => null,
          onSuccess: () => null,
          onFailure: (e) => e,
        }),
        err,
      );
    });

    yield* Test.fn("data-last applies self last")(() => {
      const f = QueryResult.match({
        onLoading: (s) => `L:${s}`,
        onSuccess: (v) => `S:${String(v)}`,
        onFailure: (e) => `F:${String(e)}`,
      });

      Assert.strictEquals(f(QueryResult.load(false)), "L:false");
      Assert.strictEquals(f(QueryResult.succeed(7)), "S:7");
      Assert.strictEquals(f(QueryResult.fail("z")), "F:z");
    });

    yield* Test.fn("type: may omit onFailure when E is never")(() => {
      const f = QueryResult.match<number, never, string, string>({
        onLoading: (s) => `L:${s}`,
        onSuccess: (v) => `S:${v}`,
      });
      expectTypeOf(f)
        .parameter(0)
        .toExtend<QueryResult.QueryResult<number, never>>();
      expectTypeOf(f).returns.toEqualTypeOf<string>();
      const succeeded = f(QueryResult.succeed(1));
      expectTypeOf(succeeded).toEqualTypeOf<string>();

      QueryResult.match<number, never, string, string, string>({
        onLoading: (s) => `L:${s}`,
        onSuccess: (v) => `S:${v}`,
        // @ts-expect-error - onFailure must not be passed when E is never
        onFailure: () => "noop",
      });
    });

    yield* Test.fn("type: onFailure is required when E is not never")(() => {
      expectTypeOf(
        QueryResult.match<number, string, string, string, string>({
          onLoading: (s) => `L:${s}`,
          onSuccess: (v) => `S:${v}`,
          onFailure: (e) => `F:${e}`,
        }),
      ).toEqualTypeOf<
        (self: QueryResult.QueryResult<number, string>) => string
      >();

      // @ts-expect-error - onFailure is required when E is not never
      QueryResult.match<number, string, string, string, string>({
        onLoading: (s) => `L:${s}`,
        onSuccess: (v) => `S:${v}`,
      });
    });
  });

  yield* Test.suite("namespace type helpers")(function* () {
    yield* Test.fn(
      "Success extracts the success type parameter from QueryResult",
    )(() => {
      type R = QueryResult.QueryResult<number, "e">;
      expectTypeOf<
        QueryResult.QueryResult.Success<R>
      >().toEqualTypeOf<number>();
    });

    yield* Test.fn(
      "Failure extracts the failure type parameter from QueryResult",
    )(() => {
      type R = QueryResult.QueryResult<number, "e">;
      expectTypeOf<QueryResult.QueryResult.Failure<R>>().toEqualTypeOf<"e">();
    });
  });
});
