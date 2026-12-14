/**
 * Binds a component's portable public declarations to one installation in a
 * parent's generated `components` registry. Only backend runners and the
 * scheduler can call these references.
 *
 * @module
 */
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
  FunctionType,
} from "convex/server";
import { getFunctionAddress } from "convex/server";
import * as Record from "effect/Record";
import type * as Schema from "effect/Schema";
import * as GenericId from "./GenericId";
import * as GroupSpec from "./GroupSpec";
import type * as Ref from "./Ref";
import * as Refs from "./Refs";
import type * as Runtime from "./RuntimeAndFunctionType";
import * as Spec from "./Spec";

declare const installation: unique symbol;

/**
 * Records the enclosing database and installed name on the generated native
 * API.
 *
 * @internal
 */
export type Installation<
  Api,
  Parent extends string,
  Name extends string,
> = Api & {
  readonly [installation]: `${Parent}/installation:${Name}`;
};

type Installed = { readonly [installation]: string };

/**
 * Creates a string-backed ID schema for a table owned by an installation. Use
 * it to store a foreign ID in the parent, including an ID from a native
 * component that has no exported schema.
 *
 * **Gotchas**
 *
 * The table name is supplied by the caller. Only the component can check
 * whether an ID belongs to its database or the caller may access the row.
 *
 * @category Schemas
 *
 * @see {@link schema} for reusing an exported component codec.
 */
export const id = <Api extends Installed, const Table extends string>(
  _api: Api,
  table: Table,
) => GenericId.foreign<Table, Api[typeof installation]>(table);

const TypeId = "~@confect/core/Component";

/**
 * The public surface of a component definition, independent of its installed
 * name. Export the generated contract from the component package without
 * importing the handlers.
 *
 * @category Models
 */
export interface Contract<Name extends string, Public> {
  readonly name: Name;
  readonly [TypeId]: (api: Installed) => object;
  readonly "~Public": Public;
}

class ComponentProto<Name extends string, Public> implements Contract<
  Name,
  Public
> {
  declare readonly "~Public": Public;
  readonly [TypeId]: (api: Installed) => object;
  constructor(
    readonly name: Name,
    spec: Spec.AnyWithProps,
  ) {
    this[TypeId] = (api) => Refs.mounted(spec, api);
  }
}

/**
 * Creates a portable contract from a generated spec and its definition name.
 * The generated `contract` module already does this for a Confect component.
 *
 * @category Constructors
 *
 * @see {@link wrap} for declaring codecs for selected native modules.
 */
export const contract = <
  const Name extends string,
  S extends Spec.AnyWithProps,
>(
  name: Name,
  spec: S,
): Contract<Name, Refs.Refs<S, Ref.AnyPublic>> =>
  new ComponentProto(name, spec);

interface Modules {
  readonly [name: string]: GroupSpec.AnyWithProps | Modules;
}

type Nonempty<T> = {
  [K in keyof T as keyof T[K] extends never ? never : K]: T[K];
};

type PublicModules<M> = Nonempty<{
  [K in keyof M]: M[K] extends GroupSpec.AnyWithProps
    ? Refs.GroupRefs<M[K], Ref.AnyPublic>
    : M[K] extends Modules
      ? PublicModules<M[K]>
      : never;
}>;

const groups = (
  modules: Modules,
): Readonly<Record<string, GroupSpec.AnyWithProps>> =>
  Record.map(modules, (entry) =>
    GroupSpec.isGroupSpec(entry)
      ? entry
      : GroupSpec.addGroupsAt(GroupSpec.make(), groups(entry)),
  );

/**
 * Describes selected modules of a vanilla component with Confect group specs.
 * Each key is one path segment, including the module file name. Declare public
 * functions with wire codecs matching the installed component's validators.
 *
 * **Gotchas**
 *
 * Binding checks the paths and function kinds, not whether the codecs agree
 * with the deployed code. This does not install middleware in a vanilla
 * handler.
 *
 * **Example** (Declaring the read operation of a native counter)
 *
 * ```ts
 * import { Component, FunctionSpec, GroupSpec } from "@confect/core";
 * import { Schema } from "effect";
 *
 * const counter = Component.wrap("counter", {
 *   counter: GroupSpec.make().addFunction(
 *     FunctionSpec.publicQuery({
 *       name: "read",
 *       args: () => ({ name: Schema.String }),
 *       returns: () => Schema.Number,
 *     }),
 *   ),
 * });
 * ```
 *
 * @category Constructors
 *
 * @see {@link native} for calling a function without codecs.
 */
export const wrap = <
  const Name extends string,
  M extends Record<string, unknown>,
>(
  name: Name,
  modules: M & (M extends Modules ? unknown : never),
): Contract<Name, PublicModules<M>> =>
  new ComponentProto(name, Spec.fromGroups(groups(modules as Modules)));

type RequiredApi<Tree> = Tree extends Ref.Any
  ? FunctionReference<Ref.FunctionType<Tree>, "internal">
  : { [K in keyof Tree]: RequiredApi<Tree[K]> };

type Mounted<
  Tree,
  From extends string,
  To extends string,
> = Tree extends Ref.Any
  ? Omit<Tree, "~FunctionVisibility" | "~Args" | "~Returns" | "~Error"> & {
      readonly "~FunctionVisibility": "internal";
      readonly "~Args": GenericId.Rebind<Ref.Args<Tree>, From, To>;
      readonly "~Returns": GenericId.Rebind<Ref.Returns<Tree>, From, To>;
      readonly "~Error": GenericId.Rebind<Ref.Error<Tree>, From, To>;
    }
  : { [K in keyof Tree]: Mounted<Tree[K], From, To> };

/**
 * Binds a contract to one entry from `confect/_generated/components`. Pass the
 * resulting leaves to the same runners as local refs, with decoded arguments.
 * The native component references determine where the calls run.
 *
 * @category Constructors
 *
 * @see {@link native} to pass wire values through unchanged.
 */
export const bind = <
  Name extends string,
  Public,
  Api extends Installed & RequiredApi<Public>,
>(
  api: Api,
  definition: Contract<Name, Public>,
): Mounted<Public, `definition:${Name}`, Api[typeof installation]> =>
  definition[TypeId](api) as Mounted<
    Public,
    `definition:${Name}`,
    Api[typeof installation]
  >;

/**
 * Reuses a component codec in its parent. IDs from the definition and its
 * nested installations take on the selected installation's path. Other IDs
 * retain their original types.
 *
 * **Gotchas**
 *
 * Foreign IDs validate as strings in the parent. Pass them back to the owning
 * component for database validation and authorization.
 *
 * @category Schemas
 *
 * @see {@link id} to declare a single foreign ID.
 */
export const schema = <
  Name extends string,
  Public,
  Api extends Installed & RequiredApi<Public>,
  S extends Schema.Top,
>(
  _api: Api,
  definition: Contract<Name, Public>,
  codec: S,
) =>
  GenericId.rebindSchema<S, `definition:${Name}`, Api[typeof installation]>(
    codec,
    `definition:${definition.name}`,
  );

type Native<
  F extends FunctionReference<FunctionType, "internal", any, any, string>,
> = Ref.ConvexRef<
  Extract<Runtime.RuntimeAndFunctionType, { functionType: F["_type"] }>,
  "internal",
  FunctionArgs<F>,
  FunctionReturnType<F>
>;

/**
 * Adapts one installed native function reference for backend runners and
 * scheduling. Arguments and results retain the native wire types, including
 * `any` when the component omits a validator. No error codecs are added.
 *
 * @category Constructors
 *
 * @see {@link bind} to use decoded values instead.
 */
export const native = <
  F extends FunctionReference<FunctionType, "internal", any, any, string>,
>(
  componentReference: F,
): Native<F> =>
  ({
    _tag: "Convex",
    convexFunctionName: getFunctionAddress(componentReference).reference,
    componentReference,
  }) as Native<F> & { readonly componentReference: F };
