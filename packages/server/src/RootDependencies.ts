import type * as RuntimeAndFunctionType from "@confect/core/RuntimeAndFunctionType";
import * as Array from "effect/Array";
import type * as Layer from "effect/Layer";

/**
 * The application's root dependencies: the default exports of
 * `confect/dependencies.ts`, whose services every function can use, and of its
 * siblings for one function type each, such as
 * `confect/dependencies.nodeAction.ts`.
 *
 * @internal
 */
export interface RootDependencies {
  readonly all?: Layer.Layer<never>;
  readonly query?: Layer.Layer<never>;
  readonly mutation?: Layer.Layer<never>;
  readonly action?: Layer.Layer<never>;
  readonly nodeAction?: Layer.Layer<never>;
}

/**
 * The root dependencies that belong to one function type each, as the types of
 * their layers.
 *
 * @internal
 */
export type ByFunctionType = Omit<RootDependencies, "all">;

/**
 * The key under which a function of the given runtime and type finds its own
 * root dependencies.
 *
 * @internal
 */
export type Key<
  RuntimeAndFunctionType_ extends RuntimeAndFunctionType.RuntimeAndFunctionType,
> = RuntimeAndFunctionType_ extends { readonly runtime: "Node" }
  ? "nodeAction"
  : RuntimeAndFunctionType_["functionType"];

/**
 * The services the root dependencies for one function type provide.
 *
 * @internal
 */
export type FunctionTypeServices<
  RootDependencies_ extends ByFunctionType,
  RuntimeAndFunctionType_ extends RuntimeAndFunctionType.RuntimeAndFunctionType,
> = RootDependencies_ extends {
  readonly [Key_ in Key<RuntimeAndFunctionType_>]: infer Dependencies extends
    Layer.Layer<never>;
}
  ? Layer.Success<Dependencies>
  : never;

/**
 * The services any of the given runtimes and function types gets from its own
 * root dependencies.
 */
type AnyServices<
  RootDependencies_ extends ByFunctionType,
  RuntimeAndFunctionType_ extends RuntimeAndFunctionType.RuntimeAndFunctionType,
> = RuntimeAndFunctionType_ extends unknown
  ? FunctionTypeServices<RootDependencies_, RuntimeAndFunctionType_>
  : never;

/**
 * The services every one of the given runtimes and function types gets from its
 * own root dependencies: those a group's dependency layers and middleware can
 * use, since they run for each of the group's functions.
 *
 * @internal
 */
export type CommonServices<
  RootDependencies_ extends ByFunctionType,
  RuntimeAndFunctionType_ extends RuntimeAndFunctionType.RuntimeAndFunctionType,
  AnyServices_ = AnyServices<RootDependencies_, RuntimeAndFunctionType_>,
> = Exclude<
  AnyServices_,
  RuntimeAndFunctionType_ extends unknown
    ? Exclude<
        AnyServices_,
        FunctionTypeServices<RootDependencies_, RuntimeAndFunctionType_>
      >
    : never
>;

/**
 * The root dependency layers for a function of the given runtime and type, in
 * the order Confect builds them: those for every function, then those for its
 * own type.
 *
 * @internal
 */
export const layers = (
  rootDependencies: RootDependencies,
  { runtime, functionType }: RuntimeAndFunctionType.RuntimeAndFunctionType,
): ReadonlyArray<Layer.Layer<never>> =>
  Array.filter(
    [
      rootDependencies.all,
      rootDependencies[runtime === "Node" ? "nodeAction" : functionType],
    ],
    (layer) => layer !== undefined,
  );
