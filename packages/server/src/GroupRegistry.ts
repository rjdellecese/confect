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
) => groupLayer.pipe(items, partitionRegistryItems);

/**
 * Builds the group layer against an empty registry and returns everything its
 * function, middleware, and dependency layers registered.
 *
 * @internal
 */
export const items = (
  groupLayer: Layer.Layer<GroupImpl.GroupImpl<"Finalized">>,
): RegistryItems.RegistryItems =>
  Effect.gen(function* () {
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

const partitionRegistryItems = (registryItems: RegistryItems.RegistryItems) => {
  const middlewareRegistryItems = new Map<
    string,
    MiddlewareRegistryItem.MiddlewareRegistryItem
  >();
  const functionRegistryItems: Record<string, unknown> = {};
  for (const [key, value] of Record.toEntries(registryItems)) {
    if (MiddlewareRegistryItem.isMiddlewareRegistryItem(value)) {
      middlewareRegistryItems.set(value.middlewareSpec.key, value);
    } else if (!DependencyRegistryItem.isDependencyRegistryItem(value)) {
      functionRegistryItems[key] = value;
    }
  }
  return {
    functionRegistryItems,
    middlewareRegistryItems,
    dependencies: DependencyRegistryItem.compose(
      DependencyRegistryItem.layers(registryItems),
    ),
  };
};
