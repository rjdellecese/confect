import { Assert, Spy, Test } from "effect/testing";
import { partialDeepStrictEqual } from "node:assert/strict";
import * as ConvexLogger from "@confect/server/ConvexLogger";
import * as Cause from "effect/Cause";
import * as Console from "effect/Console";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as References from "effect/References";
import * as TestConsole from "effect/testing/TestConsole";

const makeConsole = Effect.map(TestConsole.make, (console) => ({
  ...console,
  debug: Spy.make<Parameters<typeof console.debug>>(),
  info: Spy.make<Parameters<typeof console.info>>(),
  warn: Spy.make<Parameters<typeof console.warn>>(),
  error: Spy.make<Parameters<typeof console.error>>(),
  log: Spy.make<Parameters<typeof console.log>>(),
  trace: Spy.make<Parameters<typeof console.trace>>(),
}));

export default Test.root("ConvexLogger")(function* () {
  yield* Test.suite("ConvexLogger")(function* () {
    for (const { name, log, level, method } of [
      {
        name: "logTrace",
        log: Effect.logTrace,
        level: "TRACE",
        method: "debug",
      },
      {
        name: "logDebug",
        log: Effect.logDebug,
        level: "DEBUG",
        method: "debug",
      },
      { name: "log", log: Effect.log, level: "INFO", method: "info" },
      { name: "logInfo", log: Effect.logInfo, level: "INFO", method: "info" },
      {
        name: "logWarning",
        log: Effect.logWarning,
        level: "WARN",
        method: "warn",
      },
      {
        name: "logError",
        log: Effect.logError,
        level: "ERROR",
        method: "error",
      },
      {
        name: "logFatal",
        log: Effect.logFatal,
        level: "FATAL",
        method: "error",
      },
    ] as const) {
      yield* Test.test(`routes ${name} to console.${method} at ${level}`)(
        function* () {
          const console = yield* makeConsole;
          yield* Effect.gen(function* () {
            const services = yield* Layer.build(
              Logger.layer([ConvexLogger.logger]),
            );
            return yield* log("message").pipe(Effect.provideContext(services));
          }).pipe(
            Effect.scoped,
            Effect.provideService(Console.Console, console),
            Effect.provideService(References.MinimumLogLevel, "Trace"),
          );

          Assert.strictEquals(Spy.calls(console[method]).length, 1);
          Assert.strictEquals(Spy.args(console[method])[0]?.length, 1);
          partialDeepStrictEqual(Spy.args(console[method])[0]?.[0], {
            level,
            message: "message",
          });
          Assert.strictEquals(
            [
              ...Spy.args(console.debug),
              ...Spy.args(console.info),
              ...Spy.args(console.warn),
              ...Spy.args(console.error),
            ].length,
            1,
          );
          Assert.strictEquals(Spy.calls(console.log).length, 0);
          Assert.strictEquals(Spy.calls(console.trace).length, 0);
        },
      );
    }

    yield* Test.test("preserves messages, causes, annotations, and log spans")(
      function* () {
        const console = yield* makeConsole;
        const details = { attempt: 2 };
        yield* Effect.gen(function* () {
          const services = yield* Layer.build(
            Logger.layer([ConvexLogger.logger]),
          );
          return yield* Effect.logError(
            "failed",
            details,
            Cause.fail("unavailable"),
          ).pipe(
            Effect.annotateLogs("operation", "read"),
            Effect.withLogSpan("request"),
            Effect.provideContext(services),
          );
        }).pipe(Effect.scoped, Effect.provideService(Console.Console, console));

        const span = yield* Effect.currentSpan;
        const record = Spy.args(console.error)[0]?.[0];
        Assert.isObject(record);
        Assert.isString(record.cause);
        Assert.includes(record.cause, "unavailable");
        Assert.isObject(record.spans);
        Assert.isNumber(record.spans.request);
        Assert.isString(record.timestamp);
        Assert.isString(record.fiberId);
        Assert.equals(Spy.args(console.error), [
          [
            {
              level: "ERROR",
              message: ["failed", details],
              cause: record.cause,
              annotations: { operation: "read" },
              spans: { request: record.spans.request },
              timestamp: record.timestamp,
              fiberId: record.fiberId,
              traceId: span.traceId,
              spanId: span.spanId,
            },
          ],
        ]);
        Assert.equals(details, { attempt: 2 });
      },
    );

    yield* Test.test(
      "replaces only the default sink and leaves its inputs unchanged",
    )(
      Effect.gen(function* () {
        const custom = Logger.make(() => undefined);
        const loggers = new Set([
          Logger.defaultLogger,
          Logger.tracerLogger,
          custom,
        ]);
        const context = yield* Layer.build(ConvexLogger.layer).pipe(
          Effect.provideService(Logger.CurrentLoggers, loggers),
        );
        Assert.equals(
          Context.get(context, Logger.CurrentLoggers),
          new Set([ConvexLogger.logger, Logger.tracerLogger, custom]),
        );
        Assert.equals(
          loggers,
          new Set([Logger.defaultLogger, Logger.tracerLogger, custom]),
        );
      }).pipe(Effect.scoped),
    );

    for (const { name, loggers } of [
      { name: "custom-only", loggers: new Set([Logger.make(() => undefined)]) },
      { name: "disabled", loggers: new Set<Logger.Logger<unknown, void>>() },
    ]) {
      yield* Test.test(`does not add a console sink to ${name} logging`)(
        Effect.gen(function* () {
          const context = yield* Layer.build(ConvexLogger.layer).pipe(
            Effect.provideService(Logger.CurrentLoggers, loggers),
          );
          Assert.equals(Context.get(context, Logger.CurrentLoggers), loggers);
        }).pipe(Effect.scoped),
      );
    }
  });
});
