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
 * A registered dependency layer with its services and requirements erased.
 * `Dependency.layer` carries both in the group's types as markers, and
 * `GroupImpl.finalize` accepts the group only once every marker is provided, so
 * the composed layers require nothing further.
 *
 * @internal
 */
export type ErasedLayer = Layer.Layer<never>;

/**
 * A dependency layer registered by `Dependency.layer`, with its position among
 * the group's dependency layers.
 *
 * @internal
 */
export interface DependencyRegistryItem {
  readonly [TypeId]: TypeId;
  readonly index: number;
  readonly layer: ErasedLayer;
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
export const sorted = (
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
export const append = (
  registryItems: RegistryItems,
  layer: ErasedLayer,
): RegistryItems => {
  const index = sorted(registryItems).length;
  return {
    ...registryItems,
    [registryKey(index)]: Object.assign(new DependencyRegistryItemProto(), {
      index,
      layer,
    }) satisfies DependencyRegistryItem,
  };
};

/**
 * Composes a group's dependency layers into the one layer provided to each of
 * its handlers. A layer registered earlier is built first and feeds the layers
 * registered after it, which is the order `Layer.provide` builds them in.
 *
 * @internal
 */
export const composeLayers = (
  dependencyRegistryItems: ReadonlyArray<DependencyRegistryItem>,
): ErasedLayer | undefined =>
  Array.isReadonlyArrayNonEmpty(dependencyRegistryItems)
    ? Array.reduce(
        Array.tailNonEmpty(dependencyRegistryItems),
        Array.headNonEmpty(dependencyRegistryItems).layer,
        (providedLayer, { layer }) => Layer.provideMerge(layer, providedLayer),
      )
    : undefined;
