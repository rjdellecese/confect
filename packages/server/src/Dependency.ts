import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import type * as Types from "effect/Types";
import * as DependencyRegistryItem from "./DependencyRegistryItem";
import type * as GroupImpl from "./GroupImpl";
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
 * its `Requirements` that is not among the `AvailableServices` Confect and
 * middleware already give it.
 *
 * @category Models
 */
export type FromRequirements<Requirements, AvailableServices> = FromServices<
  Exclude<Requirements, AvailableServices>
>;

/**
 * Constrains the `Requirements` inferred for a handler or middleware
 * implementation to services a dependency layer can supply. When they include
 * one of the `IneligibleServices`, the constraint becomes `never` and the
 * implementation is rejected where it uses that service.
 *
 * @category Models
 */
export type EligibleRequirements<Requirements, IneligibleServices> = [
  Extract<Requirements, IneligibleServices>,
] extends [never]
  ? unknown
  : never;

/**
 * Registers a layer whose services are provided to every handler and middleware
 * implementation in a group.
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
 * A layer provided to a group directly is built with the group, once, when
 * Convex loads the module and before any function is invoked. Registering the
 * layer instead lets Confect build it when one of the group's functions is
 * invoked and close its scope when that invocation ends, so finalizers run on
 * every call and nothing is kept between invocations.
 *
 * A dependency layer registered later with `Layer.provide` satisfies the
 * requirements of those registered before it, as it would for ordinary layers.
 * Handle construction failures before registering, for example with
 * `Layer.orDie`.
 *
 * A middleware implementation is provided to each group that uses it, so the
 * same middleware can get a different implementation of a service in different
 * groups.
 *
 * **Gotchas**
 *
 * The layer's constructor cannot use the services Confect provides for a single
 * invocation, such as `DatabaseReader` or `Auth`: `GroupImpl.finalize` then
 * reports a `Dependency` for that service which nothing provides. Require the
 * service in the methods of the service the layer builds instead, for example
 * `Effect.Effect<number, never, DatabaseReader>`, and the handler that calls
 * the method supplies it.
 *
 * **Example** (Providing an email client to a group's handlers)
 *
 * ```ts
 * import { FunctionSpec, GroupSpec } from "@confect/core";
 * import { Dependency, FunctionImpl, GroupImpl } from "@confect/server";
 * import * as Context from "effect/Context";
 * import * as Effect from "effect/Effect";
 * import * as Layer from "effect/Layer";
 * import * as Schema from "effect/Schema";
 *
 * class EmailClient extends Context.Service<
 *   EmailClient,
 *   {
 *     readonly send: (
 *       address: string,
 *       subject: string,
 *     ) => Effect.Effect<void>;
 *   }
 * >()("app/EmailClient") {}
 *
 * const EmailClientLive = Layer.succeed(EmailClient, {
 *   send: (address, subject) => Effect.log(`To ${address}: ${subject}`),
 * });
 *
 * const invitations = GroupSpec.make().addFunction(
 *   FunctionSpec.publicAction({
 *     name: "send",
 *     args: () => ({ address: Schema.String }),
 *     returns: () => Schema.Null,
 *   }),
 * );
 *
 * const send = FunctionImpl.make(invitations, "send", ({ address }) =>
 *   Effect.gen(function* () {
 *     const emailClient = yield* EmailClient;
 *     yield* emailClient.send(address, "You're invited");
 *     return null;
 *   }),
 * );
 *
 * export default GroupImpl.make(invitations).pipe(
 *   Layer.provide(send),
 *   Layer.provide(Dependency.layer(EmailClientLive)),
 *   GroupImpl.finalize,
 * );
 * ```
 *
 * @category Layers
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
        DependencyRegistryItem.registerLayer(
          registryItems,
          // oxlint-disable-next-line quality/no-chained-type-assertions -- The markers in the returned layer's type carry these services and requirements, and `GroupImpl.finalize` requires every one to be provided.
          dependencies as unknown as Layer.Layer<never>,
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
 * registered and are not in the returned types. A layer may still require
 * services that an earlier one in the array builds, so provide each to those
 * after it.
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
