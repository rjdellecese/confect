import type * as RuntimeAndFunctionType from "@confect/core/RuntimeAndFunctionType";
import * as Array from "effect/Array";
import type * as Layer from "effect/Layer";

/**
 * The application's root dependencies: the default exports of
 * `confect/dependencies.ts`, whose services every function can use, and of its
 * siblings for one kind of function each, such as
 * `confect/dependencies.nodeAction.ts`.
 *
 * @internal
 */
export interface RootDependencies {
  readonly shared?: Layer.Layer<never>;
  readonly query?: Layer.Layer<never>;
  readonly mutation?: Layer.Layer<never>;
  readonly action?: Layer.Layer<never>;
  readonly nodeAction?: Layer.Layer<never>;
}

/**
 * The root dependencies that belong to one kind of function each, as the types
 * of their layers.
 *
 * @internal
 */
export type ByFunctionKind = Omit<RootDependencies, "shared">;

/**
 * The key under which a function of the given runtime and type finds its own
 * root dependencies.
 *
 * @internal
 */
export type FunctionKind<
  Pair extends RuntimeAndFunctionType.RuntimeAndFunctionType,
> = Pair extends { readonly runtime: "Node" }
  ? "nodeAction"
  : Pair["functionType"];

/**
 * The services the root dependencies for one kind of function provide.
 *
 * @internal
 */
export type Services<
  RootDependencies_ extends ByFunctionKind,
  Pair extends RuntimeAndFunctionType.RuntimeAndFunctionType,
> = RootDependencies_ extends {
  readonly [Kind in FunctionKind<Pair>]: infer Dependencies extends
    Layer.Layer<never>;
}
  ? Layer.Success<Dependencies>
  : never;

/**
 * The root dependency layers for a function of the given runtime and type, in
 * the order Confect builds them: those shared by every function, then those for
 * its own kind.
 *
 * @internal
 */
export const forFunction = (
  rootDependencies: RootDependencies,
  { runtime, functionType }: RuntimeAndFunctionType.RuntimeAndFunctionType,
): ReadonlyArray<Layer.Layer<never>> =>
  Array.filter(
    [
      rootDependencies.shared,
      rootDependencies[runtime === "Node" ? "nodeAction" : functionType],
    ],
    (layer) => layer !== undefined,
  );
