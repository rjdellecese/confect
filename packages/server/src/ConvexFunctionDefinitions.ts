/**
 * Prepares definitions for generated Convex registrations. Implement handlers
 * with `FunctionImpl.make` from `confect/_generated/server` rather than
 * importing this subpath.
 *
 * @module
 *
 * @internal
 */

import type * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Record from "effect/Record";
import type * as GroupSpec from "@confect/core/GroupSpec";
import type * as FunctionSpec from "@confect/core/FunctionSpec";
import type * as GroupImpl from "./GroupImpl";
import * as GroupRegistry from "./GroupRegistry";
import * as FunctionRegistryItem from "./FunctionRegistryItem";
import * as RegisteredConvexFunction from "./RegisteredConvexFunction";
import type * as RegisteredFunctions from "./RegisteredFunctions";
import * as ResolvedMiddleware from "./ResolvedMiddleware";
import type * as RootDependencies from "./RootDependencies";
import { mapLeaves } from "./internal/utils";

/**
 * @internal
 */
export interface Definitions {
  readonly [name: string]: RegisteredConvexFunction.Definition | Definitions;
}

type DefinitionTag<
  Function extends FunctionSpec.AnyWithProps,
  FunctionProvenance = FunctionSpec.FunctionProvenance<Function>,
> = FunctionProvenance extends { readonly _tag: "Convex" }
  ? "Registered"
  : `${Capitalize<FunctionSpec.FunctionVisibility<Function>>}${Capitalize<FunctionSpec.FunctionType<Function>>}`;

/**
 * @internal
 */
export type FromGroupSpec<Group extends GroupSpec.AnyWithProps> = {
  readonly [Name in FunctionSpec.Name<GroupSpec.Functions<Group>>]: Extract<
    RegisteredConvexFunction.Definition,
    {
      readonly _tag: DefinitionTag<
        FunctionSpec.WithName<GroupSpec.Functions<Group>, Name>
      >;
    }
  >;
} & {
  readonly [Name in GroupSpec.Name<GroupSpec.Groups<Group>>]: FromGroupSpec<
    GroupSpec.WithName<GroupSpec.Groups<Group>, Name>
  >;
};

/**
 * @internal
 */
export const isDefinition = (
  value: RegisteredConvexFunction.Definition | Definitions,
): value is RegisteredConvexFunction.Definition =>
  typeof value._tag === "string";

const registerDefinitions = (
  definitions: Definitions,
): RegisteredFunctions.AnyWithProps =>
  Record.map(definitions, (value) =>
    isDefinition(value)
      ? RegisteredConvexFunction.register(value)
      : registerDefinitions(value),
  );

/**
 * @internal
 */
export const register = <Group extends GroupSpec.AnyWithProps>(
  definitions: Definitions,
): RegisteredFunctions.FromGroupSpec<Group> =>
  registerDefinitions(definitions) as RegisteredFunctions.FromGroupSpec<Group>;

const build =
  (owner: string | undefined) =>
  <Group extends GroupSpec.AnyWithProps>(
    tableNames: ReadonlyArray<string>,
    groupLayer: Layer.Layer<GroupImpl.GroupImpl<"Finalized">>,
    rootDependencies?: RootDependencies.RootDependencies,
  ): FromGroupSpec<Group> => {
    const {
      functionRegistryItems,
      middlewareRegistryItems,
      dependencyRegistryItems,
    } = GroupRegistry.make(groupLayer);
    return mapLeaves<
      FunctionRegistryItem.AnyWithProps,
      RegisteredConvexFunction.Definition
    >(
      functionRegistryItems,
      FunctionRegistryItem.isFunctionRegistryItem,
      (item) =>
        Match.value(item).pipe(
          Match.tag("Convex", ({ handler }) =>
            RegisteredConvexFunction.Definition.Registered({ handler }),
          ),
          Match.tag("Confect", (confect) =>
            RegisteredConvexFunction.prepare(
              tableNames,
              confect,
              ResolvedMiddleware.resolve(
                confect,
                middlewareRegistryItems,
                dependencyRegistryItems,
                rootDependencies,
              ),
              owner,
            ),
          ),
          Match.exhaustive,
        ),
    ) as FromGroupSpec<Group>;
  };

/**
 * Generated deployment modules register each group's handlers. In `.impl.ts`
 * use `FunctionImpl.make` and `GroupImpl.finalize` from
 * `confect/_generated/server` rather than registering functions directly.
 *
 * @internal
 */
export const buildForGroup = build(undefined);

/**
 * Prepares a component group's handlers for generated deployment modules.
 *
 * @internal
 */
export const buildForComponent = <Group extends GroupSpec.AnyWithProps>(
  owner: string,
  ...args: Parameters<typeof buildForGroup>
) => build(owner)<Group>(...args);
