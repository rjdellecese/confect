import { Assert, Spy, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import {
  rejects as assertRejects,
  partialDeepStrictEqual,
} from "node:assert/strict";
import * as Record from "effect/Record";
import { UnsupportedSchemaTypeError } from "@confect/core/SchemaToValidator";
import { ConvexError, v } from "convex/values";
import type * as Handler from "@confect/server/Handler";
import * as RegisteredFunction from "@confect/server/RegisteredFunction";
import * as Console from "effect/Console";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import type * as Layer from "effect/Layer";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as Scheduler from "effect/Scheduler";
import * as TestConsole from "effect/testing/TestConsole";
import type databaseSchema from "./mock-backend/fixtures/confect/_generated/schema";

export default Test.root("RegisteredFunction")(function* () {
  yield* Test.suite("actionLayer")(function* () {
    yield* Test.fn("provides the complete schema-typed action service set")(
      () => {
        expectTypeOf<
          ReturnType<
            typeof RegisteredFunction.actionLayer<typeof databaseSchema>
          >
        >().toEqualTypeOf<
          Layer.Layer<Handler.ActionServices<typeof databaseSchema>>
        >();
      },
    );
  });

  yield* Test.suite("runHandlerPromise")(function* () {
    yield* Test.test(
      "encodes declared errors without wrapping the ConvexError",
    )(
      Effect.promise(() =>
        assertRejects(
          RegisteredFunction.runHandlerPromise(
            Schema.Struct({ count: Schema.FiniteFromString }),
          )(Effect.fail({ count: 2 })),
          new ConvexError({ count: "2" }),
        ),
      ),
    );

    yield* Test.test("does not expose undeclared errors as ConvexError data")(
      Effect.promise(() =>
        assertRejects(
          RegisteredFunction.runHandlerPromise(undefined)(
            Effect.fail({ secret: "server-only" }),
          ),
          (error: unknown) => !(error instanceof ConvexError),
        ),
      ),
    );

    yield* Test.test("does not expose an error that its schema cannot encode")(
      Effect.promise(() =>
        assertRejects(
          RegisteredFunction.runHandlerPromise(
            Schema.Struct({ count: Schema.FiniteFromString }),
          )(Effect.fail({ count: "not a number" })),
          (error: unknown) => !(error instanceof ConvexError),
        ),
      ),
    );

    yield* Test.test(
      "rethrows a ConvexError defect with its original identity",
    )(function* () {
      const defect = new ConvexError({ message: "InvalidCursor" });
      yield* Effect.promise(() =>
        assertRejects(
          RegisteredFunction.runHandlerPromise(undefined)(Effect.die(defect)),
          (error: unknown) => error === defect,
        ),
      );
    });

    yield* Test.test(
      "starts a fresh fiber with each invocation's root scheduler",
    )(function* () {
      const firstScheduler = new Scheduler.MixedScheduler("sync");
      const secondScheduler = new Scheduler.MixedScheduler("sync");
      const inspect = Effect.withFiber((fiber) =>
        Effect.succeed({
          id: fiber.id,
          scheduler: fiber.getRef(Scheduler.Scheduler),
        }),
      );
      const [first, second] = yield* Effect.promise(() =>
        Promise.all([
          RegisteredFunction.runHandlerPromise(undefined, {
            scheduler: firstScheduler,
          })(inspect),
          RegisteredFunction.runHandlerPromise(undefined, {
            scheduler: secondScheduler,
          })(inspect),
        ]),
      );
      Assert.notStrictEquals(first.id, second.id);
      Assert.strictEquals(first.scheduler, firstScheduler);
      Assert.strictEquals(second.scheduler, secondScheduler);
    });

    yield* Test.test(
      "keeps the captured console across overlapping invocations",
    )(function* () {
      const original = globalThis.console;
      const first = {
        ...original,
        info: Spy.make<Parameters<typeof original.info>>(),
      };
      const second = {
        ...original,
        info: Spy.make<Parameters<typeof original.info>>(),
      };
      const release = yield* Deferred.make<void>();
      const run = RegisteredFunction.runHandlerPromise(undefined);
      yield* Effect.promise(() => {
        globalThis.console = first;
        const firstResult = run(
          release.pipe(Deferred.await, Effect.andThen(Effect.log("first"))),
        );
        globalThis.console = second;
        const secondResult = run(Effect.log("second")).finally(() =>
          Deferred.doneUnsafe(release, Effect.void),
        );
        return Promise.all([firstResult, secondResult]).finally(() => {
          globalThis.console = original;
        });
      });
      Assert.strictEquals(Spy.calls(first.info).length, 1);
      Assert.strictEquals(Spy.args(first.info)[0]?.length, 1);
      partialDeepStrictEqual(Spy.args(first.info)[0]?.[0], {
        message: "first",
      });
      Assert.strictEquals(Spy.calls(second.info).length, 1);
      Assert.strictEquals(Spy.args(second.info)[0]?.length, 1);
      partialDeepStrictEqual(Spy.args(second.info)[0]?.[0], {
        message: "second",
      });
    });

    yield* Test.test(
      "binds each invocation's console even after Effect caches a default",
    )(function* () {
      const original = globalThis.console;
      Context.get(Context.empty(), Console.Console);
      const first = {
        ...original,
        info: Spy.make<Parameters<typeof original.info>>(),
        log: Spy.make<Parameters<typeof original.log>>(),
      };
      const second = {
        ...original,
        info: Spy.make<Parameters<typeof original.info>>(),
        log: Spy.make<Parameters<typeof original.log>>(),
      };
      const run = RegisteredFunction.runHandlerPromise(undefined);
      yield* Effect.promise(() => {
        globalThis.console = first;
        return run(Effect.log("first"))
          .then(() => {
            globalThis.console = second;
            return run(Effect.log("second"));
          })
          .finally(() => {
            globalThis.console = original;
          });
      });
      Assert.strictEquals(Spy.calls(first.info).length, 1);
      Assert.strictEquals(Spy.args(first.info)[0]?.length, 1);
      partialDeepStrictEqual(Spy.args(first.info)[0]?.[0], {
        message: "first",
      });
      Assert.strictEquals(Spy.calls(second.info).length, 1);
      Assert.strictEquals(Spy.args(second.info)[0]?.length, 1);
      partialDeepStrictEqual(Spy.args(second.info)[0]?.[0], {
        message: "second",
      });
      Assert.strictEquals(Spy.calls(first.log).length, 0);
      Assert.strictEquals(Spy.calls(second.log).length, 0);
    });

    yield* Test.test(
      "keeps Info filtering and tracer logging while allowing handler overrides",
    )(function* () {
      const console = {
        ...(yield* TestConsole.make),
        debug: Spy.make<Parameters<Console.Console["debug"]>>(),
        info: Spy.make<Parameters<Console.Console["info"]>>(),
      };
      const run = RegisteredFunction.runHandlerPromise(undefined);
      const loggers = yield* Effect.promise(() =>
        run(
          Effect.gen(function* () {
            yield* Effect.logTrace("hidden trace");
            yield* Effect.logDebug("hidden debug");
            yield* Effect.logInfo("visible");
            const MinimumLogLevelResult = yield* References.MinimumLogLevel;
            Assert.strictEquals(MinimumLogLevelResult, "Info");
            return yield* Logger.CurrentLoggers;
          }).pipe(Effect.provideService(Console.Console, console)),
        ),
      );
      Assert.strictEquals(loggers.has(Logger.tracerLogger), true);
      Assert.strictEquals(Spy.calls(console.debug).length, 0);
      Assert.strictEquals(Spy.calls(console.info).length, 1);
      Assert.strictEquals(Spy.args(console.info)[0]?.length, 1);
      partialDeepStrictEqual(Spy.args(console.info)[0]?.[0], {
        message: "visible",
      });

      const custom =
        Spy.make<Parameters<Logger.Logger<unknown, void>["log"]>>();
      yield* Effect.promise(() =>
        run(
          Effect.logInfo("custom").pipe(
            Effect.provideService(
              Logger.CurrentLoggers,
              new Set([Logger.make(custom)]),
            ),
            Effect.provideService(Console.Console, console),
          ),
        ),
      );
      Assert.strictEquals(Spy.calls(custom).length, 1);
      Assert.strictEquals(Spy.calls(console.info).length, 1);
    });
  });

  yield* Test.suite("toConvexDefinition")(function* () {
    yield* Test.fn(
      "materializes each validator independently into a stable data property",
    )(() => {
      const args = { text: v.string() };
      const returns = v.array(v.string());
      const prepared = {
        args: Spy.make<() => typeof args>(() => args),
        returns: Spy.make<() => typeof returns>(() => returns),
        handler: (text: string) => [text],
      };
      const definition = RegisteredFunction.toConvexDefinition(prepared);

      Assert.strictEquals(definition.handler, prepared.handler);
      Assert.equals(Record.keys(definition), ["handler", "args", "returns"]);
      Assert.strictEquals(Spy.calls(prepared.args).length, 0);
      Assert.strictEquals(Spy.calls(prepared.returns).length, 0);

      Assert.strictEquals(definition.returns, returns);
      Assert.strictEquals(definition.returns, returns);
      Assert.strictEquals(Spy.calls(prepared.returns).length, 1);
      Assert.strictEquals(Spy.calls(prepared.args).length, 0);
      Assert.equals(Object.getOwnPropertyDescriptor(definition, "returns"), {
        value: returns,
        writable: false,
        enumerable: true,
        configurable: false,
      });

      Assert.strictEquals(definition.args, args);
      Assert.strictEquals(definition.args, args);
      Assert.strictEquals(Spy.calls(prepared.args).length, 1);
      Assert.equals(Object.getOwnPropertyDescriptor(definition, "args"), {
        value: args,
        writable: false,
        enumerable: true,
        configurable: false,
      });
      Assert.equals(Record.keys(prepared), ["args", "returns", "handler"]);
      Assert.strictEquals(typeof prepared.args, "function");
      Assert.strictEquals(typeof prepared.returns, "function");
    });

    yield* Test.fn(
      "propagates a compiler failure only when its validator is requested",
    )(() => {
      const failure = UnsupportedSchemaTypeError.make({ schemaType: "Symbol" });
      const prepared = {
        args: Spy.make<() => never>(() => {
          throw failure;
        }),
        returns: Spy.make<typeof v.null>(() => v.null()),
        handler: () => null,
      };
      const definition = RegisteredFunction.toConvexDefinition(prepared);

      Assert.strictEquals(Spy.calls(prepared.args).length, 0);
      Assert.strictEquals(definition.returns.kind, "null");
      Assert.strictEquals(
        Assert.throws(() => definition.args),
        failure,
      );
      Assert.strictEquals(Spy.calls(prepared.args).length, 1);
      Assert.strictEquals(Spy.calls(prepared.returns).length, 1);
      Assert.strictEquals(typeof prepared.args, "function");
    });
  });
});
