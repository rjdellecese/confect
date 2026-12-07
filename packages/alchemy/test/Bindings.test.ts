import { Bindings, Runtime } from "@confect/alchemy";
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
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";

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

const deploy = <Services, E>(
  declarations: Layer.Layer<Services, E, Bindings.DeclarationServices>,
) =>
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
      // oxlint-disable-next-line effecttsgo/unsafe-effect-type-assertion -- No test binding declares a resource, so no provider is reached.
      declarations as Layer.Layer<Services, E>,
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
  it.effect("records at deploy what the deployed functions read", () =>
    Effect.gen(function* () {
      const bindings = Bindings.make(OutboxLive);
      const variables = yield* deploy(bindings.declarations);
      expect(variables).toEqual({
        OUTBOX_QUEUE_URL: "https://queue.example",
        [Runtime.hostLogicalIdVariable]: "Functions",
      });

      for (const [name, value] of Record.toEntries(variables)) {
        vi.stubEnv(name, value);
      }
      const context = yield* Layer.build(bindings.runtime);
      expect(Context.get(context, Outbox)).toEqual({
        queueUrl: "https://queue.example",
      });
      expect(Context.getOption(context, Self)).toEqual(
        Option.some({ Type: "Convex.Functions", LogicalId: "Functions" }),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("provides Alchemy's runtime services alongside the bindings", () =>
    Effect.gen(function* () {
      vi.stubEnv("OUTBOX_QUEUE_URL", "https://queue.example");
      const context = yield* Layer.build(Bindings.make(OutboxLive).runtime);
      const runtimeContext = Context.get(context, RuntimeContext);
      const queueUrl = yield* runtimeContext.get("OUTBOX_QUEUE_URL");
      expect(queueUrl).toBe("https://queue.example");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "fails the invocation with a defect when a binding cannot be constructed",
    () =>
      Effect.gen(function* () {
        const failing = Layer.effect(
          Outbox,
          Effect.fail("unreachable" as const),
        );
        const exit = yield* Bindings.make(failing).runtime.pipe(
          Layer.build,
          Effect.exit,
        );
        expect(exit._tag).toBe("Failure");
        expectTypeOf(Bindings.make(failing).runtime).toEqualTypeOf<
          Layer.Layer<Outbox | Runtime.Services>
        >();
      }).pipe(Effect.scoped),
  );

  it("keeps the deploy requirements and errors on declarations and erases them from runtime", () => {
    const constructor: Effect.Effect<
      { readonly queueUrl: string | undefined },
      "failed",
      Provider<any> | Stage | RuntimeContext
    > = Effect.succeed({ queueUrl: undefined });
    const needsProvider = Layer.effect(Outbox, constructor);
    const bindings = Bindings.make(needsProvider);
    expectTypeOf(bindings.declarations).toEqualTypeOf<
      Layer.Layer<Outbox, "failed", Provider<any> | Stage>
    >();
    expectTypeOf(bindings.runtime).toEqualTypeOf<
      Layer.Layer<Outbox | Runtime.Services>
    >();
    expect(Bindings.isBindings(bindings)).toBe(true);
    expect(Bindings.isBindings(needsProvider)).toBe(false);
  });

  it("rejects a layer that requires a service only the application could provide", () => {
    type AcceptedRequirements = Layer.Services<
      Parameters<typeof Bindings.make>[0]
    >;
    expectTypeOf<Stage | RuntimeContext>().toExtend<AcceptedRequirements>();
    expectTypeOf<Outbox>().not.toExtend<AcceptedRequirements>();
  });
});
