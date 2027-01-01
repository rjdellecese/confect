import { expectTypeOf } from "expect-type";
import { Assert, Spy, Test } from "effect/testing";

import * as FunctionProvenance from "@confect/core/FunctionProvenance";
import * as Schema from "effect/Schema";
export default Test.root("FunctionProvenance")(function* () {
  yield* Test.suite("Confect")(function* () {
    yield* Test.fn(
      "keeps schema callbacks lazy and preserves exact schema types",
    )(() => {
      const fields = { count: Schema.FiniteFromString };
      const args = Spy.make<() => typeof fields>(() => fields);
      const returns = Spy.make<() => typeof Schema.String>(() => Schema.String);
      const error = Spy.make<() => typeof Schema.Boolean>(() => Schema.Boolean);
      const provenance = FunctionProvenance.Confect(args, returns, error);

      expectTypeOf(provenance).toEqualTypeOf<
        FunctionProvenance.Confect<
          typeof fields,
          typeof Schema.String,
          typeof Schema.Boolean,
          FunctionProvenance.Standard
        >
      >();
      Assert.strictEquals(Spy.calls(args).length, 0);
      Assert.strictEquals(Spy.calls(returns).length, 0);
      Assert.strictEquals(Spy.calls(error).length, 0);
      Assert.strictEquals("error" in provenance, true);
      Assert.strictEquals(Spy.calls(error).length, 0);
      Assert.strictEquals(provenance.args.fields, fields);
      Assert.strictEquals(provenance.args, provenance.args);
      Assert.strictEquals(provenance.returns, Schema.String);
      Assert.strictEquals(provenance.returns, Schema.String);
      Assert.strictEquals(provenance.error, Schema.Boolean);
      Assert.strictEquals(provenance.error, Schema.Boolean);
      Assert.strictEquals(Spy.calls(args).length, 1);
      Assert.strictEquals(Spy.calls(returns).length, 1);
      Assert.strictEquals(Spy.calls(error).length, 1);
    });

    yield* Test.fn(
      "does not install an error getter when no error callback is supplied",
    )(() => {
      const fields = {};
      const provenance = FunctionProvenance.Confect(
        () => fields,
        () => Schema.String,
      );

      expectTypeOf(provenance).toEqualTypeOf<
        FunctionProvenance.Confect<
          typeof fields,
          typeof Schema.String,
          never,
          FunctionProvenance.Standard
        >
      >();
      Assert.strictEquals("error" in provenance, false);
    });
  });

  yield* Test.suite("ConfectPaginated")(function* () {
    yield* Test.fn(
      "keeps schema callbacks and composed schemas lazy and memoized",
    )(() => {
      const fields = { count: Schema.FiniteFromString };
      const userArgs = Spy.make<() => typeof fields>(() => fields);
      const item = Spy.make<() => typeof Schema.FiniteFromString>(
        () => Schema.FiniteFromString,
      );
      const error = Spy.make<() => typeof Schema.Boolean>(() => Schema.Boolean);
      const provenance = FunctionProvenance.ConfectPaginated(
        userArgs,
        item,
        error,
      );

      expectTypeOf(provenance).toEqualTypeOf<
        FunctionProvenance.ConfectPaginated<
          typeof fields,
          typeof Schema.FiniteFromString,
          typeof Schema.Boolean
        >
      >();
      Assert.strictEquals(Spy.calls(userArgs).length, 0);
      Assert.strictEquals(Spy.calls(item).length, 0);
      Assert.strictEquals(Spy.calls(error).length, 0);
      Assert.strictEquals("error" in provenance, true);
      Assert.strictEquals(Spy.calls(error).length, 0);
      Assert.strictEquals(provenance.kind.userArgs.fields, fields);
      Assert.strictEquals(provenance.kind.item, Schema.FiniteFromString);
      Assert.strictEquals(provenance.kind.page, provenance.kind.page);
      Assert.strictEquals(provenance.args, provenance.args);
      Assert.strictEquals(provenance.returns, provenance.returns);
      Assert.strictEquals(provenance.error, Schema.Boolean);
      Assert.strictEquals(provenance.error, Schema.Boolean);
      Assert.strictEquals(Spy.calls(userArgs).length, 1);
      Assert.strictEquals(Spy.calls(item).length, 1);
      Assert.strictEquals(Spy.calls(error).length, 1);
    });

    yield* Test.fn("preserves the no-error type and absent error property")(
      () => {
        const fields = {};
        const provenance = FunctionProvenance.ConfectPaginated(
          () => fields,
          () => Schema.String,
        );

        expectTypeOf(provenance).toEqualTypeOf<
          FunctionProvenance.ConfectPaginated<
            typeof fields,
            typeof Schema.String
          >
        >();
        Assert.strictEquals("error" in provenance, false);
      },
    );
  });
});
