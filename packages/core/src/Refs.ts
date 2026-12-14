/**
 * Builds the application's generated function refs. Default-import `refs` from
 * `confect/_generated/refs` rather than importing this package subpath.
 *
 * @module
 *
 * @internal
 */

import type { Types } from "effect";
import { pipe } from "effect/Function";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import type * as FunctionSpec from "./FunctionSpec";
import type * as GroupSpec from "./GroupSpec";
import type * as MiddlewareSpec from "./MiddlewareSpec";
import * as Ref from "./Ref";
import * as Spec from "./Spec";

/**
 * Computes the filtered tree used by generated function refs. For an
 * application type, use `typeof refs.public` or `typeof refs.internal` on the
 * default import from `confect/_generated/refs`.
 *
 * @internal
 */
export type Refs<
  Spec_ extends Spec.AnyWithProps,
  Predicate extends Ref.Any = Ref.Any,
> = Types.Simplify<OmitEmpty<Helper<Spec.Groups<Spec_>, Predicate>>>;

/**
 * Names the two views of a generated ref tree. Use the default `refs` from
 * `confect/_generated/refs` and its `public` and `internal` members instead of
 * naming this interface.
 *
 * @internal
 */
export interface FromSpec<Spec_ extends Spec.AnyWithProps> {
  /**
   * Refs typed for public functions, usable by clients and server-side callers.
   *
   * @category Models
   */
  public: Refs<Spec_, Ref.AnyPublic>;
  /**
   * Refs typed for internal functions, usable only by server-side callers.
   *
   * @category Models
   */
  internal: Refs<Spec_, Ref.AnyInternal>;
}

type Backend<Tree> = Tree extends Ref.Any
  ? Omit<Tree, "~FunctionVisibility"> & {
      readonly "~FunctionVisibility": "internal";
    }
  : { [K in keyof Tree]: Backend<Tree[K]> };

/**
 * Types component-local calls, including public exports, as backend only.
 *
 * @internal
 */
export type FromComponent<S extends Spec.AnyWithProps> = {
  public: Backend<Refs<S, Ref.AnyPublic>>;
  internal: Refs<S, Ref.AnyInternal>;
};

/**
 * Computes the ref subtree for a single component module.
 *
 * @internal
 */
export type GroupRefs<
  Group extends GroupSpec.AnyWithProps,
  Predicate extends Ref.Any,
> = Types.Simplify<
  OmitEmpty<Helper<GroupSpec.Groups<Group>, Predicate>> &
    FilteredFunctions<
      GroupSpec.Functions<Group>,
      Predicate,
      MiddlewareSpec.Error<GroupSpec.MiddlewareSpecs<Group>>
    >
>;

type OmitEmpty<T> = {
  [K in keyof T as keyof T[K] extends never ? never : K]: T[K];
};

type FunctionSpecMatchesPredicate<
  FunctionSpec_ extends FunctionSpec.AnyWithProps,
  Predicate extends Ref.Any,
> =
  Ref.Ref<
    FunctionSpec.RuntimeAndFunctionType<FunctionSpec_>,
    FunctionSpec.FunctionVisibility<FunctionSpec_>,
    any,
    any,
    any
  > extends Predicate
    ? true
    : false;

type FilteredFunctions<
  FunctionSpecs extends FunctionSpec.AnyWithProps,
  Predicate extends Ref.Any,
  MiddlewareError,
> = {
  [
    Name in FunctionSpec.Name<FunctionSpecs> as FunctionSpec.WithName<
      FunctionSpecs,
      Name
    > extends infer FunctionSpec_ extends FunctionSpec.AnyWithProps
      ? FunctionSpecMatchesPredicate<FunctionSpec_, Predicate> extends true
        ? Name
        : never
      : never
  ]: FunctionSpec.WithName<FunctionSpecs, Name> extends infer F extends
    FunctionSpec.AnyWithProps
    ? Ref.FromFunctionSpec<
        F,
        F extends {
          readonly functionProvenance: { readonly _tag: "Confect" };
        }
          ? | MiddlewareError
            | MiddlewareSpec.Error<FunctionSpec.MiddlewareSpecs<F>>
          : never
      >
    : never;
};

type Helper<
  Groups extends GroupSpec.AnyWithProps,
  Predicate extends Ref.Any,
> = {
  [GroupName in GroupSpec.Name<Groups>]: GroupSpec.WithName<
    Groups,
    GroupName
  > extends infer Group extends GroupSpec.AnyWithProps
    ? GroupRefs<Group, Predicate>
    : never;
};

type Any =
  | {
      readonly [key: string]: Any;
    }
  | Ref.Any;

/**
 * Builds the generated ref tree from the project spec. Default-import `refs`
 * from `confect/_generated/refs` instead of constructing the tree directly.
 *
 * @internal
 */
export const make = <Spec_ extends Spec.AnyWithProps>(
  spec: Spec_,
): FromSpec<Spec_> => {
  const refs = makeHelper(Spec.groups(spec));
  return { public: refs, internal: refs } as FromSpec<Spec_>;
};

/**
 * Builds component-local refs for the generated `refs` module.
 *
 * @internal
 */
export const component = <S extends Spec.AnyWithProps>(
  spec: S,
): FromComponent<S> => make(spec) as FromComponent<S>;

interface Children {
  readonly [name: string]: Children & Ref.FunctionReference<Ref.Any>;
}

/**
 * Pairs public declarations with the corresponding installed API leaves.
 *
 * @internal
 */
export const mounted = (spec: Spec.AnyWithProps, api: unknown): object =>
  makeHelper(Spec.groups(spec), Option.none(), api as Children);

const makeHelper = (
  groups: Record.ReadonlyRecord<string, GroupSpec.AnyWithProps>,
  convexFunctionNamespace: Option.Option<string> = Option.none(),
  api?: Children,
): Any =>
  pipe(
    groups,
    Record.map((group, name) => {
      const currentConvexFunctionNamespace = Option.match(
        convexFunctionNamespace,
        {
          onNone: () => name,
          onSome: (parentNamespace) => `${parentNamespace}/${name}`,
        },
      );

      const children = api?.[name];
      const functions =
        api === undefined
          ? group.functions
          : Record.filter(
              group.functions,
              (fn) => fn.functionVisibility === "public",
            );
      return Record.union(
        makeHelper(
          group.groups,
          Option.some(currentConvexFunctionNamespace),
          children,
        ),
        Record.map(functions, (function_) =>
          Ref.make(
            currentConvexFunctionNamespace,
            function_,
            group.middlewareAttachments,
            children?.[function_.name],
          ),
        ),
        (_subGroup, _function) => {
          throw new Error(
            `Group and function at same level have same name ('${Ref.getConvexFunctionName(_function)}')`,
          );
        },
      );
    }),
    Record.filter(
      (group) => api === undefined || !Record.isEmptyReadonlyRecord(group),
    ),
  );
