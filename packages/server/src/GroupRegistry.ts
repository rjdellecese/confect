import * as Array from "effect/Array";
import { pipe } from "effect/Function";
import * as Record from "effect/Record";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Registry from "./Registry";
import type * as RegistryItems from "./RegistryItems";
import type * as GroupImpl from "./GroupImpl";
import * as DependencyRegistryItem from "./DependencyRegistryItem";
import * as MiddlewareRegistryItem from "./MiddlewareRegistryItem";

/**
 * @internal
 */
export const make = (
  groupLayer: Layer.Layer<GroupImpl.GroupImpl<"Finalized">>,
) => {
  const registryItems = Effect.gen(function* () {
    const registry = yield* Registry.Registry;
    return yield* Ref.get(registry);
  }).pipe(
    Effect.provide(
      groupLayer.pipe(
        Layer.provideMerge(
          Layer.succeed(
            Registry.Registry,
            Ref.makeUnsafe<RegistryItems.RegistryItems>({}),
          ),
        ),
      ),
    ),
    Effect.runSync,
  );

  return partitionRegistryItems(registryItems);
};

const partitionRegistryItems = (registryItems: RegistryItems.RegistryItems) => {
  const middlewareRegistryItems = new Map(
    pipe(
      Record.values(registryItems),
      Array.filter(MiddlewareRegistryItem.isMiddlewareRegistryItem),
      Array.map((item) => [item.middlewareSpec.key, item] as const),
    ),
  );
  const functionRegistryItems = Record.filter(
    registryItems,
    (item) =>
      !MiddlewareRegistryItem.isMiddlewareRegistryItem(item) &&
      !DependencyRegistryItem.isDependencyRegistryItem(item),
  );
  const dependencyRegistryItems =
    DependencyRegistryItem.inRegistrationOrder(registryItems);
  return {
    functionRegistryItems,
    middlewareRegistryItems,
    dependencyRegistryItems,
  };
};
