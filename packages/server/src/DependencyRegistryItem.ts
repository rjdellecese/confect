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
 * `Dependencies.layer` carries both in the group's types as markers, and
 * `GroupImpl.finalize` accepts the group only once every marker is provided, so
 * the composed layers require nothing further.
 *
 * @internal
 */
export type ErasedLayer = Layer.Layer<never>;

/**
 * A dependency layer registered by `Dependencies.layer`, with its position
 * among the group's dependency layers.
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
 * The group's dependency layers, in the order they registered.
 *
 * @internal
 */
export const layers = (items: RegistryItems): ReadonlyArray<ErasedLayer> =>
  pipe(
    Record.values(items),
    Array.filter(isDependencyRegistryItem),
    Array.sort(
      Order.mapInput(
        Order.Number,
        ({ index }: DependencyRegistryItem) => index,
      ),
    ),
    Array.map(({ layer }) => layer),
  );

/**
 * Registers `layer` after the dependency layers already in `items`.
 *
 * @internal
 */
export const append = (
  items: RegistryItems,
  layer: ErasedLayer,
): RegistryItems => {
  const index = layers(items).length;
  return {
    ...items,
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
export const compose = (
  dependencyLayers: ReadonlyArray<ErasedLayer>,
): ErasedLayer | undefined =>
  Array.isReadonlyArrayNonEmpty(dependencyLayers)
    ? Array.reduce(
        Array.tailNonEmpty(dependencyLayers),
        Array.headNonEmpty(dependencyLayers),
        (provided, layer) => Layer.provideMerge(layer, provided),
      )
    : undefined;
