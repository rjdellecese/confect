import type * as FunctionSpec from "@confect/core/FunctionSpec";
import type * as GroupSpec from "@confect/core/GroupSpec";
import type * as MiddlewareSpec from "@confect/core/MiddlewareSpec";
import * as Registry from "./Registry";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as DatabaseSchema from "./DatabaseSchema";
import type * as Dependency from "./Dependency";
import type * as Handler from "./Handler";
import { setNestedProperty } from "./internal/utils";
import * as FunctionRegistryItem from "./FunctionRegistryItem";
import type * as RootDependencies from "./RootDependencies";

/**
 * Service that marks a named function in a group as implemented. A group's
 * layer requires one such service for each function in its spec.
 *
 * @category Services
 */
export interface FunctionImpl<Name_ extends string> {
  /**
   * Name of the implemented function within its group.
   *
   * @category Models
   */
  readonly name: Name_;
}

/**
 * @internal
 */
export const FunctionImpl = <Name_ extends string>({ name }: { name: Name_ }) =>
  Context.Service<FunctionImpl<Name_>>(`@confect/server/FunctionImpl/${name}`);

const UnknownFunctionErrorTypeId =
  "~@confect/server/FunctionImpl/UnknownFunctionError";

/**
 * Defect raised when building a `FunctionImpl.make` layer whose function name
 * its group spec does not declare. The type of `FunctionImpl.make` rules this
 * out, so it arises only from code that was not typechecked, such as an impl
 * saved before its spec during `confect dev`.
 *
 * @internal
 */
export class UnknownFunctionError extends Schema.TaggedError<UnknownFunctionError>()(
  "UnknownFunctionError",
  {
    functionName: Schema.String,
    specFunctionNames: Schema.Array(Schema.String),
  },
) {
  /**
   * Marks this value as an unknown function error for runtime guards.
   */
  readonly [UnknownFunctionErrorTypeId] = UnknownFunctionErrorTypeId;

  /**
   * Returns `true` when the value is an `UnknownFunctionError`.
   */
  static is(u: unknown): u is UnknownFunctionError {
    return Predicate.hasProperty(u, UnknownFunctionErrorTypeId);
  }
}

const functionSpecFor = (
  group: GroupSpec.AnyWithProps,
  name: string,
): Result.Result<FunctionSpec.AnyWithProps, UnknownFunctionError> =>
  Result.fromOption(Record.get(group.functions, name), () =>
    UnknownFunctionError.make({
      functionName: name,
      specFunctionNames: Record.keys(group.functions),
    }),
  );

/**
 * The services the handler of function `Name_` can use without a dependency
 * layer: those Confect provides to its function type, and those provided by
 * middleware attached to the group or the function.
 */
type AvailableServices<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
  Group extends GroupSpec.AnyWithProps,
  Name_ extends string,
> =
  | Handler.Services<
      DatabaseSchema_,
      FunctionSpec.WithName<GroupSpec.Functions<Group>, Name_>
    >
  | MiddlewareSpec.Provides<
      | GroupSpec.MiddlewareSpecs<Group>
      | FunctionSpec.MiddlewareSpecs<
          FunctionSpec.WithName<GroupSpec.Functions<Group>, Name_>
        >
    >;

/**
 * Application-typed function builder exported as `FunctionImpl` by
 * `_generated/server`. Its handlers see the database services for the
 * application's schema.
 *
 * @remarks
 *   Codegen support: this interface names the generated builder shape; do not
 *   import it directly. Use `FunctionImpl.make` from
 *   `confect/_generated/server`; to name the builder's type, use `typeof
 *   FunctionImpl`.
 *
 * @category Models
 */
export interface Builder<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
  RootDependencies_ extends RootDependencies.ByFunctionType =
    RootDependencies.ByFunctionType,
> {
  /**
   * Creates an implementation layer for one named function in a group spec.
   *
   * **Details**
   *
   * A Confect handler accepts decoded arguments and returns an Effect with the
   * spec's declared result and error types. It can use the services available
   * in its runtime and those provided by middleware attached to the group or
   * function, and those of the application's root dependencies for its function
   * type, such as the default export of `confect/dependencies.query.ts` for a
   * query. Any other service it uses becomes a requirement of the returned
   * layer, satisfied by a `Dependency.layer` that builds the service or by the
   * root dependencies every function shares.
   *
   * @category Layers
   *
   * @param group - Group declaration from the sibling `.spec.ts` module.
   * @param name - Name of the function to implement within the group.
   * @param handler - Effect handler for a Confect function, or the native
   *   registered function for a plain Convex function.
   *
   * @returns A layer to provide to `GroupImpl.make(group)` before finalization.
   */
  readonly make: <
    Group extends GroupSpec.AnyWithProps,
    const Name_ extends FunctionSpec.Name<GroupSpec.Functions<Group>>,
    Requirements extends Dependency.EligibleRequirements<
      Requirements,
      Handler.UnavailableServices<
        DatabaseSchema_,
        AvailableServices<DatabaseSchema_, Group, Name_>
      >
    > = never,
  >(
    group: Group,
    name: Name_,
    handler: Handler.WithName<
      DatabaseSchema_,
      GroupSpec.Functions<Group>,
      Name_,
      AvailableServices<DatabaseSchema_, Group, Name_> | Requirements
    >,
  ) => Layer.Layer<
    FunctionImpl<Name_>,
    never,
    Dependency.FromRequirements<
      Requirements,
      | AvailableServices<DatabaseSchema_, Group, Name_>
      | RootDependencies.FunctionTypeServices<
          RootDependencies_,
          FunctionSpec.WithName<
            GroupSpec.Functions<Group>,
            Name_
          >["runtimeAndFunctionType"]
        >
    >
  >;
}

/**
 * The `FunctionImpl` builder typed to the application's database, without
 * loading its tables, and to its root dependencies for each function type:
 * `RootDependencies_` maps `query`, `mutation`, `action`, and `nodeAction` to
 * the layers default-exported from `confect/dependencies.query.ts` and its
 * siblings. Use `FunctionImpl.make` from `confect/_generated/server` instead of
 * calling this directly.
 *
 * @internal
 */
export const builder = <
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
  RootDependencies_ extends RootDependencies.ByFunctionType =
    RootDependencies.ByFunctionType,
>(): Builder<DatabaseSchema_, RootDependencies_> => ({
  make: (group, name, handler) =>
    Layer.effect(
      FunctionImpl({ name }),
      Effect.gen(function* () {
        const functionSpec = yield* Effect.fromResult(
          functionSpecFor(group, name),
        );
        const registry = yield* Registry.Registry;

        yield* Ref.update(registry, (registryItems) =>
          setNestedProperty(
            registryItems,
            [name],
            FunctionRegistryItem.make({
              functionSpec,
              groupMiddlewareAttachments: group.middlewareAttachments,
              handler,
            }),
          ),
        );

        return { name };
      }).pipe(Effect.orDie),
    ),
});

export const {
  /**
   * Creates a function implementation layer without specializing its database
   * services to an application schema. Import `FunctionImpl` from
   * `_generated/server` to use its schema-typed `FunctionImpl.make` method with
   * the same arguments.
   *
   * @category Layers
   */
  make,
} = builder<DatabaseSchema.AnyWithProps>();

/**
 * Get the function implementation service type for a specific function name.
 *
 * @internal
 */
export type ForFunction<Name_ extends string> = FunctionImpl<Name_>;

/**
 * Get all function implementation services required for a group spec.
 *
 * @internal
 */
export type FromGroupSpec<Group extends GroupSpec.AnyWithProps> =
  FunctionSpec.Name<
    GroupSpec.Functions<Group>
  > extends infer FunctionNames extends string
    ? FunctionNames extends string
      ? FunctionImpl<FunctionNames>
      : never
    : never;
