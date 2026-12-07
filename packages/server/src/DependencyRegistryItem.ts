import * as Array from "effect/Array";
import { pipe } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import type { RegistryItems } from "./RegistryItems";

/**
 * @internal
 */
export const TypeId = "~@confect/server/DependencyRegistryItem";
/**
 * @internal
 */
export type TypeId = typeof TypeId;

/**
 * A dependency layer registered by `Dependency.layer`, with its position among
 * the group's dependency layers. The layer is typed as providing and requiring
 * nothing: its services and requirements live in the group's types as
 * `Dependency` markers instead.
 *
 * @internal
 */
export interface DependencyRegistryItem {
  readonly [TypeId]: TypeId;
  readonly index: number;
  readonly layer: Layer.Layer<never>;
}

class DependencyRegistryItemProto {
  get [TypeId](): TypeId {
    return TypeId;
  }
}

/**
 * @internal
 */
export const isDependencyRegistryItem = (
  u: unknown,
): u is DependencyRegistryItem => Predicate.hasProperty(u, TypeId);

/**
 * @internal
 */
export const registryKey = (index: number): string => `dependency:${index}`;

/**
 * The group's dependency registry items, in the order they registered.
 *
 * @internal
 */
export const inRegistrationOrder = (
  registryItems: RegistryItems,
): ReadonlyArray<DependencyRegistryItem> =>
  pipe(
    Record.values(registryItems),
    Array.filter(isDependencyRegistryItem),
    Array.sort(
      Order.mapInput(
        Order.Number,
        ({ index }: DependencyRegistryItem) => index,
      ),
    ),
  );

/**
 * Registers `layer` after the dependency layers already in `registryItems`.
 *
 * @internal
 */
export const registerLayer = (
  registryItems: RegistryItems,
  layer: Layer.Layer<never>,
): RegistryItems => {
  const index = inRegistrationOrder(registryItems).length;
  return {
    ...registryItems,
    [registryKey(index)]: Object.assign(new DependencyRegistryItemProto(), {
      index,
      layer,
    }) satisfies DependencyRegistryItem,
  };
};

/**
 * Merges the application's root dependencies and a group's dependency layers
 * into the one layer provided to each of the group's handlers, providing each
 * layer to those after it. The root dependencies come first, those shared by
 * every function before those for the function's own kind, then the group's
 * layers in registration order: a layer registered earlier is the one
 * `Layer.provide` builds first, so it feeds the later ones. `Dependency.layer`
 * carries every layer's services and requirements in the group's types as
 * markers, and `GroupImpl.finalize` accepts the group only once each marker is
 * provided by the group or by the root dependencies, so the merged layer
 * requires nothing further.
 *
 * @internal
 */
export const provideMergeInRegistrationOrder = (
  dependencyRegistryItems: ReadonlyArray<DependencyRegistryItem>,
  rootDependencies: ReadonlyArray<Layer.Layer<never>> = [],
): Layer.Layer<never> | undefined => {
  const layers = [
    ...rootDependencies,
    ...Array.map(dependencyRegistryItems, ({ layer }) => layer),
  ];
  return Array.isReadonlyArrayNonEmpty(layers)
    ? Array.reduce(
        Array.tailNonEmpty(layers),
        Array.headNonEmpty(layers),
        (providedLayer, layer) => Layer.provideMerge(layer, providedLayer),
      )
    : undefined;
};
