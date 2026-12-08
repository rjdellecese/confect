import * as Output from "alchemy/Output";
import type { Provider, ProviderCollectionLike } from "alchemy/Provider";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { Self } from "alchemy/Self";
import type { Stack } from "alchemy/Stack";
import type { Stage } from "alchemy/Stage";
import * as Array from "effect/Array";
import type * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Runtime from "./runtime.js";

/**
 * @internal
 */
export const TypeId = "~@confect/alchemy/Bindings/Bindings";

/**
 * The key under which a `Bindings` value holds the layer it was made from. Only
 * this package reads it, so that the layer reaches a function or a stack
 * through the checked constructors alone.
 *
 * @internal
 */
export const LayerTypeId: unique symbol = Symbol.for(
  "~@confect/alchemy/Bindings/Bindings/layer",
);

/**
 * @internal
 */
export class BindingsProto<Name extends string, Services, E, Requirements> {
  readonly [TypeId] = TypeId;
  readonly name: Name;
  readonly [LayerTypeId]: Layer.Layer<Services, E, Requirements>;
  constructor(name: Name, layer: Layer.Layer<Services, E, Requirements>) {
    this.name = name;
    this[LayerTypeId] = layer;
  }
}

/**
 * The layer the functions' host builds at deploy for a stack that declares
 * `bindings`. It runs their constructors, and records on the deployment the
 * host's logical ID and the names of the bindings, which the runtime layers
 * read back.
 *
 * @internal
 */
export const declarations = (
  bindings: ReadonlyArray<{
    readonly name: string;
    readonly [LayerTypeId]: Layer.Layer<any, any, any>;
  }>,
): Layer.Layer<
  never,
  Config.ConfigError,
  ProviderCollectionLike | Provider<any> | Stack | Stage | RuntimeContext | Self
> =>
  Layer.mergeAll(
    Layer.effectDiscard(
      Effect.gen(function* () {
        const host = yield* Self;
        const runtimeContext = yield* RuntimeContext;
        yield* runtimeContext.set(
          Runtime.hostLogicalIdVariable,
          Output.literal(host.LogicalId),
        );
        yield* runtimeContext.set(
          Runtime.declaredBindingsVariable,
          Output.literal(Array.map(bindings, ({ name }) => name)),
        );
      }),
    ),
    ...Array.map(
      bindings,
      (binding) =>
        // oxlint-disable-next-line effecttsgo/any-unknown-in-error-context -- The list holds bindings of different services. `Bindings.make` and `Functions.make` bound each one's requirements and errors to those named in the return type.
        binding[LayerTypeId] as Layer.Layer<
          never,
          Config.ConfigError,
          | ProviderCollectionLike
          | Provider<any>
          | Stack
          | Stage
          | RuntimeContext
          | Self
        >,
    ),
  );
