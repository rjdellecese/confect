import * as Output from "alchemy/Output";
import type { BaseRuntimeContext } from "alchemy/RuntimeContext";
import {
  packEnvValueKeepRedacted,
  RuntimeContext,
  sanitizeKey,
} from "alchemy/RuntimeContext";
import { Self } from "alchemy/Self";
import { Stack } from "alchemy/Stack";
import * as Array from "effect/Array";
import type * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Runtime from "./runtime.js";

/**
 * A deployment variable's value as the host recorded it: the string a deployed
 * function reads, redacted when the value it was packed from was.
 *
 * @internal
 */
export type Variable = Output.Output<string | Redacted.Redacted<string>>;

/**
 * The deployment variables that building a stack's bindings recorded.
 *
 * @internal
 */
export interface Variables {
  /**
   * The variables that the bindings and the host itself set through the runtime
   * context, which deployed functions read back by the same names.
   */
  readonly bound: Readonly<Record<string, Variable>>;
  /**
   * The values that the bindings' constructors read from `Config` on the
   * deploying machine, by the names deployed functions read them under.
   */
  readonly configured: Readonly<Record<string, Variable>>;
}

/**
 * Builds a stack's bindings once, as the host of the functions resource
 * `logicalId`, and returns the deployment variables they recorded.
 *
 * **Details**
 *
 * The bindings see a runtime context of the type deployed functions have, whose
 * `set` records a variable and whose `get` finds nothing, the functions
 * resource as `Self`, and a config provider that records every value a
 * constructor reads. The stack's name and stage are recorded under the names
 * the runtime layer reads them from. Nothing marks the process as an Alchemy
 * runtime, so the bindings declare their resources.
 *
 * @internal
 */
export const record = <Requirements>(
  logicalId: string,
  declarations: Layer.Layer<never, Config.ConfigError, Requirements>,
) =>
  Effect.gen(function* () {
    const bound = yield* Ref.make<Readonly<Record<string, Variable>>>({});
    const configured = yield* Ref.make<Readonly<Record<string, Variable>>>({});
    const recordIn =
      (variables: Ref.Ref<Readonly<Record<string, Variable>>>) =>
      (variableName: string, output: Output.Output) =>
        Ref.update(variables, (recorded) => ({
          ...recorded,
          [variableName]: Output.map(output, packEnvValueKeepRedacted),
        }));
    const runtimeContext: BaseRuntimeContext = {
      Type: Runtime.hostType,
      id: logicalId,
      env: {},
      get: () => Effect.undefined,
      set: (variableName, output) =>
        Effect.as(recordIn(bound)(variableName, output), variableName),
    };
    const ambientConfigProvider = yield* ConfigProvider.ConfigProvider;
    const recordingConfigProvider = ConfigProvider.make((path) =>
      Effect.tap(ambientConfigProvider.load(path), (node) =>
        node?._tag === "Value"
          ? recordIn(configured)(
              sanitizeKey(pipe(path, Array.map(String), Array.join("_"))),
              Output.literal(Redacted.make(node.value)),
            )
          : Effect.void,
      ),
    );
    const stack = yield* Stack;
    yield* runtimeContext.set(
      Runtime.stackNameVariable,
      Output.literal(stack.name),
    );
    yield* runtimeContext.set(
      Runtime.stageVariable,
      Output.literal(stack.stage),
    );
    yield* Layer.build(declarations).pipe(
      Effect.scoped,
      Effect.provideService(RuntimeContext, runtimeContext),
      Effect.provideService(Self, {
        Type: Runtime.hostType,
        LogicalId: logicalId,
      }),
      Effect.provideService(
        ConfigProvider.ConfigProvider,
        recordingConfigProvider,
      ),
    );
    const variables: Variables = {
      bound: yield* Ref.get(bound),
      configured: yield* Ref.get(configured),
    };
    return variables;
  });
