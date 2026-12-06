import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import type * as Types from "effect/Types";
import * as DependencyRegistryItem from "./DependencyRegistryItem";
import type * as DatabaseSchema from "./DatabaseSchema";
import type * as GroupImpl from "./GroupImpl";
import type * as Handler from "./Handler";
import * as GroupRegistry from "./GroupRegistry";
import * as Registry from "./Registry";

const TypeId = "~@confect/server/Dependency/Dependency";

/**
 * Marks a service that a group's handlers or dependency layers still need.
 *
 * **Details**
 *
 * `FunctionImpl.make` and `MiddlewareImpl` builders require one marker for each
 * service their code uses beyond those Confect and middleware provide.
 * `Dependency.layer` provides the markers for the services its layer builds. No
 * value exists for a marker at runtime.
 *
 * @category Models
 */
export interface Dependency<in out Service> {
  readonly [TypeId]: {
    readonly _Service: Types.Invariant<Service>;
  };
}

/**
 * The {@link Dependency} marker of each service in a union.
 *
 * @category Models
 */
export type FromServices<Services> = Services extends unknown
  ? Dependency<Services>
  : never;

/**
 * The markers a handler or middleware implementation requires: one for each of
 * its `Requirements` that is not among the `ProvidedServices` Confect and
 * middleware already give it.
 *
 * @category Models
 */
export type FromRequirements<Requirements, ProvidedServices> = FromServices<
  Exclude<Requirements, ProvidedServices>
>;

/**
 * Constrains the `Requirements` inferred for a handler or middleware
 * implementation to those a dependency layer can provide. When they include one
 * of the `UnprovidableServices`, the constraint becomes `never` and the
 * implementation is rejected where it uses the service.
 *
 * @category Models
 */
export type ProvidableRequirements<Requirements, UnprovidableServices> = [
  Extract<Requirements, UnprovidableServices>,
] extends [never]
  ? unknown
  : never;

/**
 * The Confect services that belong to other function types than the one whose
 * `ProvidedServices` are given. No dependency layer can provide them.
 *
 * @category Models
 */
export type UnprovidedConfectServices<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
  ProvidedServices,
> = Exclude<Handler.AnyServices<DatabaseSchema_>, ProvidedServices>;

/**
 * Registers a layer whose services are provided to every Confect function and
 * middleware in a group.
 *
 * **When to use**
 *
 * Use for services a handler is built from and its callers never see, such as a
 * client for an external API, a logger, or a domain service shared by several
 * functions. Use middleware when the caller of the function should know about
 * it, because it reads who is calling or fails with a typed error.
 *
 * **Details**
 *
 * Confect builds the layer when one of the group's functions is invoked and
 * closes its scope when that invocation ends, so finalizers run on every call.
 * A dependency layer registered later with `Layer.provide` satisfies the
 * requirements of those registered before it, as it would for ordinary layers.
 * Handle construction failures before registering, for example with
 * `Layer.orDie`.
 *
 * **Gotchas**
 *
 * - A layer's constructor cannot use the services of a single invocation, such as
 *   `DatabaseReader` or `Auth`. A method of the service it builds can.
 * - Nothing is kept between invocations. Do not use a dependency layer to cache a
 *   value or to start work that outlives the call.
 * - Functions registered from native Convex definitions do not receive
 *   dependencies.
 *
 * @category Layers
 *
 * @example
 *   ```ts
 *   import { Dependency, FunctionImpl, GroupImpl } from "@confect/server";
 *   import { FunctionSpec, GroupSpec } from "@confect/core";
 *   import * as Config from "effect/Config";
 *   import * as Array from "effect/Array";
 *   import * as Context from "effect/Context";
 *   import * as Effect from "effect/Effect";
 *   import * as Layer from "effect/Layer";
 *   import * as Schema from "effect/Schema";
 *
 *   class Greeter extends Context.Service<
 *   Greeter,
 *   { readonly greet: (name: string) => string }
 *   >()("app/Greeter") {}
 *
 *   const GreeterLive = Layer.effect(
 *   Greeter,
 *   Effect.gen(function* () {
 *   const greeting = yield* Config.String("GREETING");
 *   return { greet: (name) => `${greeting}, ${name}` };
 *   }),
 *   ).pipe(Layer.orDie);
 *
 *   const spec = GroupSpec.make().addFunction(
 *   FunctionSpec.publicQuery({
 *   name: "greet",
 *   args: () => ({ name: Schema.String }),
 *   returns: () => Schema.String,
 *   }),
 *   );
 *
 *   const greet = FunctionImpl.make(spec, "greet", ({ name }) =>
 *   Effect.map(Effect.service(Greeter), (greeter) => greeter.greet(name)),
 *   );
 *
 *   export default GroupImpl.make(spec).pipe(
 *   Layer.provide(greet),
 *   Layer.provide(Dependency.layer(GreeterLive)),
 *   GroupImpl.finalize,
 *   );
 *   ```
 *
 * @param dependencies - Layer that builds the services. Its own requirements
 *   become requirements of the group, to be satisfied by another dependency
 *   layer.
 *
 * @returns A layer to provide to the group, or to a single function or
 *   middleware layer, before `GroupImpl.finalize`.
 */
export const layer = <Services, Requirements = never>(
  dependencies: Layer.Layer<Services, never, Requirements>,
): Layer.Layer<FromServices<Services>, never, FromServices<Requirements>> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const registry = yield* Registry.Registry;
      yield* Ref.update(registry, (registryItems) =>
        DependencyRegistryItem.append(
          registryItems,
          // oxlint-disable-next-line quality/no-chained-type-assertions -- The markers in the returned layer's type carry the erased services and requirements, and `GroupImpl.finalize` requires every one to be provided.
          dependencies as unknown as DependencyRegistryItem.ErasedLayer,
        ),
      );
      // The markers have no runtime value: registering the layer is the whole
      // effect, and the handlers receive its services per invocation.
      return Context.empty() as Context.Context<FromServices<Services>>;
    }),
  );

/**
 * Returns the dependency layers registered in a group, in the order Confect
 * builds them, without building any of them.
 *
 * **When to use**
 *
 * Use in deployment tooling that must construct an application's dependency
 * layers outside Convex, for example to discover the resources they bind before
 * the functions are pushed.
 *
 * **Details**
 *
 * The services and requirements of each layer were checked when it was
 * registered and are erased here. A layer may still require services that an
 * earlier one in the array builds, so provide each to those after it.
 *
 * @category Accessors
 *
 * @param group - Finalized group implementation, as default-exported by an
 *   `.impl.ts` module.
 *
 * @returns The registered layers, earliest first.
 */
export const layers = (
  group: Layer.Layer<GroupImpl.GroupImpl<"Finalized">>,
): ReadonlyArray<Layer.Layer<never>> =>
  Array.map(
    GroupRegistry.make(group).dependencyRegistryItems,
    (dependencyRegistryItem) => dependencyRegistryItem.layer,
  );
