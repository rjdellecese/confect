import { Bindings } from "@confect/alchemy";
import * as Functions from "@confect/alchemy/Functions";
import {
  afterEach,
  describe,
  expect,
  expectTypeOf,
  it,
  vi,
} from "@effect/vitest";
import * as Output from "alchemy/Output";
import type { Provider } from "alchemy/Provider";
import type { BaseRuntimeContext } from "alchemy/RuntimeContext";
import { packEnvValue, RuntimeContext } from "alchemy/RuntimeContext";
import { Self } from "alchemy/Self";
import type { Stage } from "alchemy/Stage";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as internal from "../src/internal/bindings";
import * as Runtime from "../src/internal/runtime";

afterEach(() => {
  vi.unstubAllEnvs();
  globalThis.__ALCHEMY_RUNTIME__ = undefined;
});

class Outbox extends Context.Service<
  Outbox,
  { readonly queueUrl: string | undefined }
>()("@confect/alchemy/test/Bindings.test/Outbox") {}

// A binding in Alchemy's shape: at deploy it records a value under a key, and
// wherever it is constructed it reads that key back.
const OutboxLive = Layer.effect(
  Outbox,
  Effect.gen(function* () {
    const runtimeContext = yield* RuntimeContext;
    if (globalThis.__ALCHEMY_RUNTIME__ !== true) {
      yield* runtimeContext.set(
        "OUTBOX_QUEUE_URL",
        Output.literal("https://queue.example"),
      );
    }
    return {
      queueUrl: yield* runtimeContext.get<string>("OUTBOX_QUEUE_URL"),
    };
  }),
);

const outbox = Bindings.make("Outbox", OutboxLive);
const OutboxFunctions = Functions.make(outbox);

// Stands in for `alchemy deploy`: builds the declarations with a host that
// collects the variables the bindings record.
const deploy = (bindings: Parameters<typeof internal.declarations>[0]) =>
  Effect.gen(function* () {
    const variables: Record<string, string> = {};
    const runtimeContext: BaseRuntimeContext = {
      Type: "Convex.Functions",
      id: "Functions",
      env: {},
      get: () => Effect.undefined,
      set: (key, output) =>
        Effect.sync(() => {
          if (Output.isLiteralExpr(output)) {
            variables[key] = packEnvValue(output.value);
          }
          return key;
        }),
    };
    yield* Layer.build(
      // oxlint-disable-next-line effecttsgo/unsafe-effect-type-assertion -- No test binding declares a resource, so only the host services provided below are reached.
      internal.declarations(bindings) as Layer.Layer<never, never>,
    ).pipe(
      Effect.provideService(RuntimeContext, runtimeContext),
      Effect.provideService(Self, {
        Type: "Convex.Functions",
        LogicalId: "Functions",
      }),
    );
    return variables;
  }).pipe(Effect.scoped);

describe("make", () => {
  it("names a layer without being one", () => {
    expect(outbox.name).toBe("Outbox");
    expect(Bindings.isBindings(outbox)).toBe(true);
    expect(Bindings.isBindings(OutboxLive)).toBe(false);
    expect(Layer.isLayer(outbox)).toBe(false);
    expectTypeOf(outbox).toEqualTypeOf<
      Bindings.Bindings<"Outbox", Outbox, never, RuntimeContext>
    >();
  });

  it("rejects a layer that requires a service only the application could provide", () => {
    type AcceptedRequirements = Layer.Services<
      Parameters<typeof Bindings.make>[1]
    >;
    expectTypeOf<Stage | RuntimeContext>().toExtend<AcceptedRequirements>();
    expectTypeOf<Outbox>().not.toExtend<AcceptedRequirements>();
  });
});

describe("runtime", () => {
  it.effect(
    "reads in a deployed function what the stack recorded at deploy",
    () =>
      Effect.gen(function* () {
        const variables = yield* deploy([outbox]);
        expect(variables).toEqual({
          OUTBOX_QUEUE_URL: "https://queue.example",
          [Runtime.hostLogicalIdVariable]: "Functions",
          [Runtime.declaredBindingsVariable]: '["Outbox"]',
        });

        for (const [name, value] of Record.toEntries(variables)) {
          vi.stubEnv(name, value);
        }
        const context = yield* Layer.build(
          Bindings.runtime<typeof OutboxFunctions>()(outbox),
        );
        expect(Context.get(context, Outbox)).toEqual({
          queueUrl: "https://queue.example",
        });
        expect(Context.getOption(context, Self)).toEqual(
          Option.some({ Type: "Convex.Functions", LogicalId: "Functions" }),
        );
        const runtimeContext = Context.get(context, RuntimeContext);
        const queueUrl = yield* runtimeContext.get("OUTBOX_QUEUE_URL");
        expect(queueUrl).toBe("https://queue.example");
      }).pipe(Effect.scoped),
  );

  it("provides the bindings' services and Alchemy's runtime services, requiring nothing", () => {
    const needsProvider = Bindings.make(
      "NeedsProvider",
      Layer.effect(
        Outbox,
        Effect.succeed({ queueUrl: undefined }) as Effect.Effect<
          { readonly queueUrl: string | undefined },
          "failed",
          Provider<any> | Stage | RuntimeContext
        >,
      ),
    );
    type Declared = Bindings.Declared<"NeedsProvider">;
    expectTypeOf(Bindings.runtime<Declared>()(needsProvider)).toEqualTypeOf<
      Layer.Layer<Outbox | Bindings.RuntimeServices>
    >();
  });

  it("rejects bindings the named stack does not declare", () => {
    const other = Bindings.make("Other", OutboxLive);
    // @ts-expect-error The stack's functions declare "Outbox" only.
    const rejected = Bindings.runtime<typeof OutboxFunctions>()(other);
    expect(Layer.isLayer(rejected)).toBe(true);
    expectTypeOf(Bindings.runtime<typeof OutboxFunctions>())
      .parameter(0)
      .not.toExtend<typeof other>();
    const Both = Functions.make(outbox, other);
    expect(Layer.isLayer(Bindings.runtime<typeof Both>()(other))).toBe(true);
  });

  it("rejects every call that does not name a stack's functions", () => {
    // @ts-expect-error The type of the stack's functions is required.
    const unnamed = Bindings.runtime()(outbox);
    const unspecific = Bindings.runtime<Bindings.Declared<string>>()(
      // @ts-expect-error A type that declares any name at all checks nothing.
      outbox,
    );
    expect(Layer.isLayer(unnamed)).toBe(true);
    expect(Layer.isLayer(unspecific)).toBe(true);
  });

  it.effect(
    "fails the invocation with a defect naming bindings the deployment's stack did not declare",
    () =>
      Effect.gen(function* () {
        const other = Bindings.make("Other", OutboxLive);
        const Both = Functions.make(outbox, other);
        const variables = yield* deploy([outbox]);
        for (const [name, value] of Record.toEntries(variables)) {
          vi.stubEnv(name, value);
        }
        const exit = yield* Bindings.runtime<typeof Both>()(other).pipe(
          Layer.build,
          Effect.exit,
        );
        const defect = Exit.isFailure(exit)
          ? Cause.squash(exit.cause)
          : undefined;
        expect(Bindings.UndeclaredBindingsError.is(defect)).toBe(true);
        expect(defect).toMatchObject({
          binding: "Other",
          declared: ["Outbox"],
        });
        expect((defect as Error).message).toContain(
          'The bindings "Other" were not declared',
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails the same way when no stack recorded any bindings on the deployment",
    () =>
      Effect.gen(function* () {
        const exit = yield* Bindings.runtime<typeof OutboxFunctions>()(
          outbox,
        ).pipe(Layer.build, Effect.exit);
        const defect = Exit.isFailure(exit)
          ? Cause.squash(exit.cause)
          : undefined;
        expect(defect).toMatchObject({
          _tag: "UndeclaredBindingsError",
          binding: "Outbox",
          declared: [],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails the invocation with a defect when a binding cannot be constructed",
    () =>
      Effect.gen(function* () {
        const failing = Bindings.make(
          "Failing",
          Layer.effect(Outbox, Effect.fail("unreachable" as const)),
        );
        vi.stubEnv(Runtime.declaredBindingsVariable, '["Failing"]');
        const exit = yield* Bindings.runtime<Bindings.Declared<"Failing">>()(
          failing,
        ).pipe(Layer.build, Effect.exit);
        expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
      }).pipe(Effect.scoped),
  );
});
