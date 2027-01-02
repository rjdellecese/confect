import { Assert, Spy, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import type {
  DefaultFunctionArgs,
  GenericActionCtx,
  GenericDataModel,
} from "convex/server";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import { FunctionSpec, Ref } from "@confect/core";
import * as ActionRunner from "@confect/server/ActionRunner";
import { ConvexError } from "convex/values";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

type NativeCall = (
  ref: Parameters<GenericActionCtx<GenericDataModel>["runAction"]>[0],
  args?: DefaultFunctionArgs,
) => Promise<string>;

class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  id: Schema.String,
}) {}

const definition = {
  name: "count",
  args: () => ({ count: Schema.FiniteFromString }),
  returns: () => Schema.FiniteFromString,
  error: () => NotFound,
};
const ref = Ref.make("notes", FunctionSpec.publicAction(definition));
const emptyRef = Ref.make(
  "notes",
  FunctionSpec.publicAction({
    name: "empty",
    returns: () => Schema.String,
  }),
);

export default Test.root("ActionRunner")(function* () {
  yield* Test.suite("ActionRunner")(function* () {
    yield* Test.test(
      "encodes arguments and decodes results lazily on each execution",
    )(function* () {
      const native = Spy.make<NativeCall>(() => Promise.resolve("2"));

      const services = yield* Layer.build(ActionRunner.layer(native));
      const runner = Context.get(services, ActionRunner.ActionRunner);
      const args = { count: 1 };
      const operation = runner.runAction(ref, args);
      expectTypeOf(operation).toEqualTypeOf<
        Effect.Effect<number, NotFound | Schema.SchemaError>
      >();
      Assert.strictEquals(Spy.calls(native).length, 0);
      const operationResult = yield* operation;
      Assert.strictEquals(operationResult, 2);
      const operationResult2 = yield* operation;
      Assert.strictEquals(operationResult2, 2);
      Assert.strictEquals(Spy.calls(native).length, 2);
      Assert.contains(Spy.args(native), [
        Ref.getFunctionReference(ref),
        {
          count: "1",
        },
      ]);
      Assert.equals(args, { count: 1 });
    });

    yield* Test.test(
      "allows omitted arguments only for empty-argument references",
    )(function* () {
      const native = Spy.make<NativeCall>(() => Promise.resolve("ok"));

      const services = yield* Layer.build(ActionRunner.layer(native));
      const runner = Context.get(services, ActionRunner.ActionRunner);
      const runActionResult = yield* runner.runAction(emptyRef);
      Assert.strictEquals(runActionResult, "ok");
      Assert.contains(Spy.args(native), [
        Ref.getFunctionReference(emptyRef),
        {},
      ]);
      const check = () => {
        expectTypeOf(
          Ref.make("notes", FunctionSpec.publicQuery(definition)),
        ).not.toExtend<Parameters<typeof runner.runAction>[0]>();
        expectTypeOf(
          // @ts-expect-error Required arguments cannot be omitted.
          runner.runAction(ref),
        ).toBeObject();
        expectTypeOf(
          // @ts-expect-error Arguments use decoded rather than encoded values.
          runner.runAction(ref, { count: "1" }),
        ).toBeObject();
        expectTypeOf(
          // @ts-expect-error Actions do not support transaction options.
          runner.runAction(ref, { count: 1 }, { transactionLimits: {} }),
        ).toBeObject();
      };
      expectTypeOf(check).toBeFunction();
    });

    yield* Test.test(
      "preserves declared errors, schema failures, and unknown defects",
    )(function* () {
      const failure = new Error("offline");
      let calls = 0;
      const native = Spy.make<NativeCall>(() => {
        switch (++calls) {
          case 1:
            return Promise.reject(
              new ConvexError({ _tag: "NotFound", id: "abc" }),
            );
          case 2:
            return Promise.resolve("not a number");
          default:
            return Promise.reject(failure);
        }
      });

      const services = yield* Layer.build(ActionRunner.layer(native));
      const runner = Context.get(services, ActionRunner.ActionRunner);
      const flipResult = yield* Effect.flip(
        runner.runAction(ref, { count: 1 }),
      );
      Assert.equals(flipResult, NotFound.make({ id: "abc" }));
      const flipResult2 = yield* Effect.flip(
        runner.runAction(ref, { count: 1 }),
      );
      Assert.instanceOf(flipResult2, Schema.SchemaError);
      const pipeResult = yield* runner
        .runAction(ref, { count: 1 })
        .pipe(Effect.catchDefect(Effect.succeed));
      Assert.strictEquals(pipeResult, failure);
      const flipResult3 = yield* Effect.flip(
        runner.runAction(ref, { count: Number.NaN }),
      );
      Assert.instanceOf(flipResult3, Schema.SchemaError);
      Assert.strictEquals(Spy.calls(native).length, 3);
    });
  });
});
