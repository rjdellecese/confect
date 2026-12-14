/**
 * Registers Node actions in generated deployment modules. Implement actions
 * with `FunctionImpl.make` from `confect/_generated/server` rather than
 * importing this subpath.
 *
 * @module
 *
 * @internal
 */

import * as NodeServices from "@effect/platform-node/NodeServices";
import { actionGeneric, internalActionGeneric } from "convex/server";
import type { DefaultFunctionArgs, FunctionVisibility } from "convex/server";
import type { Effect } from "effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import type * as DatabaseSchema from "./DatabaseSchema";
import * as RegisteredFunction from "./RegisteredFunction";
import * as FunctionRegistryItem from "./FunctionRegistryItem";
import * as ResolvedMiddleware from "./ResolvedMiddleware";
import * as GroupRegistry from "./GroupRegistry";
import type * as GroupSpec from "@confect/core/GroupSpec";
import type * as GroupImpl from "./GroupImpl";
import type * as Handler from "./Handler";
import type * as RegisteredFunctions from "./RegisteredFunctions";
import type * as RootDependencies from "./RootDependencies";
import { mapLeaves } from "./internal/utils";

const build =
  (owner: string | undefined) =>
  <Group extends GroupSpec.AnyWithProps>(
    groupLayer: Layer.Layer<GroupImpl.GroupImpl<"Finalized">>,
    rootDependencies?: RootDependencies.RootDependencies,
  ): RegisteredFunctions.FromGroupSpec<Group> => {
    const {
      functionRegistryItems,
      middlewareRegistryItems,
      dependencyRegistryItems,
    } = GroupRegistry.make(groupLayer);
    return mapLeaves<FunctionRegistryItem.AnyWithProps, RegisteredFunction.Any>(
      functionRegistryItems,
      FunctionRegistryItem.isFunctionRegistryItem,
      (item) =>
        Match.value(item).pipe(
          Match.tag("Convex", ({ handler }) => handler),
          Match.tag("Confect", (confect) =>
            make(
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
    ) as RegisteredFunctions.FromGroupSpec<Group>;
  };

/**
 * Generated modules register a Node group's actions. Define the group with
 * `GroupSpec.makeNode()` and implement its actions with `FunctionImpl.make`
 * from `confect/_generated/server` instead of registering them directly.
 *
 * @internal
 */
export const buildForGroup = build(undefined);

/**
 * Registers a generated component group's Node actions without app identity.
 *
 * @internal
 */
export const buildForComponent = <Group extends GroupSpec.AnyWithProps>(
  owner: string,
  ...args: Parameters<typeof buildForGroup>
) => build(owner)<Group>(...args);

/**
 * @internal
 */
export const make = (
  item: FunctionRegistryItem.ConfectFunctionRegistryItem,
  resolvedMiddlewares: ReadonlyArray<ResolvedMiddleware.ResolvedMiddleware> = [],
  owner?: string,
): RegisteredFunction.Any => {
  const genericFunction = Match.value(item.functionVisibility).pipe(
    Match.literalsExhaustive({
      public: () => actionGeneric,
      internal: () => internalActionGeneric,
    }),
  );

  return genericFunction(
    RegisteredFunction.toConvexDefinition(
      nodeActionFunction({
        owner,
        name: item.name,
        functionVisibility: item.functionVisibility,
        schemas: item,
        handler: item.handler,
        resolvedMiddlewares,
      }),
    ),
  );
};

const nodeActionFunction = <
  Args,
  ConvexArgs extends DefaultFunctionArgs,
  Returns,
  ConvexReturns,
  E,
>({
  owner,
  name,
  functionVisibility,
  schemas,
  handler,
  resolvedMiddlewares,
}: {
  owner: string | undefined;
  name: string;
  functionVisibility: FunctionVisibility;
  schemas: RegisteredFunction.Codecs<Args, ConvexArgs, Returns, ConvexReturns>;
  handler: (
    a: Args,
  ) => Effect.Effect<
    Returns,
    E,
    | Handler.ActionServices<DatabaseSchema.AnyWithProps>
    | NodeServices.NodeServices
  >;
  resolvedMiddlewares: ReadonlyArray<ResolvedMiddleware.ResolvedMiddleware>;
}) =>
  RegisteredFunction.actionFunctionBase({
    name,
    functionVisibility,
    owner,
    schemas,
    handler,
    resolvedMiddlewares,
    createLayer: (ctx) =>
      Layer.mergeAll(
        RegisteredFunction.actionLayer(
          ctx,
          owner === undefined ? "app" : "component",
        ),
        NodeServices.layer,
      ),
  });
