import * as Array from "effect/Array";
import * as MiddlewareAttachment from "./MiddlewareAttachment";
import type {
  DefaultFunctionArgs,
  FunctionType,
  FunctionVisibility,
  RegisteredAction,
  RegisteredMutation,
  RegisteredQuery,
} from "convex/server";
import type * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";
import * as FunctionProvenance from "./FunctionProvenance";
import { validateConfectFunctionIdentifier } from "./Identifier";
import type * as MiddlewareSpec from "./MiddlewareSpec";
import * as RuntimeAndFunctionType from "./RuntimeAndFunctionType";

/**
 * @internal
 */
export const TypeId = "~@confect/core/FunctionSpec";
/**
 * @internal
 */
export type TypeId = typeof TypeId;

/**
 * @internal
 */
export const isFunctionSpec = (u: unknown): u is AnyWithProps =>
  Predicate.hasProperty(u, TypeId);

/**
 * The data a {@link FunctionSpec} carries, without its methods. Erased
 * constraints such as {@link AnyWithProps} extend it so they accept every
 * function spec. Annotate values with {@link FunctionSpec} instead.
 *
 * @internal
 */
export interface Props<
  RuntimeAndFunctionType_ extends RuntimeAndFunctionType.RuntimeAndFunctionType,
  FunctionVisibility_ extends FunctionVisibility,
  Name_ extends string,
  FunctionProvenance_ extends FunctionProvenance.FunctionProvenance,
  MiddlewareSpecs_ extends MiddlewareSpec.AnyMiddlewareSpec = never,
> {
  /**
   * Identifies a Confect function declaration.
   *
   * @category Models
   */
  readonly [TypeId]: TypeId;
  /**
   * The execution runtime and function kind: query, mutation, or action.
   *
   * @category Models
   */
  readonly runtimeAndFunctionType: RuntimeAndFunctionType_;
  /**
   * Whether clients may call this function or only server-side callers may.
   *
   * @category Models
   */
  readonly functionVisibility: FunctionVisibility_;
  /**
   * The function's local name within its group.
   *
   * @category Models
   */
  readonly name: Name_;
  /**
   * Whether the function uses Confect codecs or a plain Convex handler. Confect
   * schemas remain lazy until accessed.
   *
   * @category Models
   */
  readonly functionProvenance: FunctionProvenance_;
  /**
   * Function-level middleware declarations in attachment order.
   *
   * @category Middleware
   */
  readonly middlewareSpecs: ReadonlyArray<MiddlewareSpecs_>;
  /**
   * Function-level middleware declarations paired with their attachment
   * options.
   *
   * @category Middleware
   */
  readonly middlewareAttachments: ReadonlyArray<
    MiddlewareAttachment.MiddlewareAttachment<MiddlewareSpecs_>
  >;
}

/**
 * The client-safe declaration of a function's name, runtime, visibility,
 * schemas, and middleware. Create one with a function constructor, then add it
 * to a `GroupSpec`. The handler is supplied separately through
 * `@confect/server`; a spec does not execute the function.
 *
 * **Details**
 *
 * For a function declared with Effect codecs,
 * {@link FunctionSpec.middleware | .middleware()} returns a new spec without
 * changing the original.
 *
 * **Gotchas**
 *
 * Plain Convex adapters return the same shape, but their handlers cannot use
 * Confect middleware.
 *
 * @category Models
 */
export interface FunctionSpec<
  RuntimeAndFunctionType_ extends RuntimeAndFunctionType.RuntimeAndFunctionType,
  FunctionVisibility_ extends FunctionVisibility,
  Name_ extends string,
  FunctionProvenance_ extends FunctionProvenance.FunctionProvenance,
  MiddlewareSpecs_ extends MiddlewareSpec.AnyMiddlewareSpec = never,
> extends Props<
  RuntimeAndFunctionType_,
  FunctionVisibility_,
  Name_,
  FunctionProvenance_,
  MiddlewareSpecs_
> {
  /**
   * Attaches middleware to this function's handler. The group chain runs first,
   * then the function's attachments run in order. Attach a provider before
   * middleware that needs its services.
   *
   * **Gotchas**
   *
   * Supply the decoded options value; attaching middleware does not decode or
   * coerce it. To attach the same policy more than once, it must declare
   * options, and each attachment's value must be distinct under the schema's
   * equivalence. Codegen and server registration check these values.
   *
   * @category Combinators
   *
   * @param middlewareSpec - A Confect middleware covering this function's kind.
   * @param options - The required attachment value, or no argument for a policy
   *   without options.
   *
   * @returns A new spec with the attachment; this spec is unchanged.
   *
   * @throws For a plain Convex function, an unsupported function kind, or a
   *   duplicate middleware key without an options schema.
   */
  middleware<MiddlewareSpec_ extends MiddlewareSpec.AnyMiddlewareSpec>(
    middlewareSpec: MiddlewareSpec_ &
      MiddlewareSpec.ValidateFunctionAttach<
        MiddlewareSpec_,
        RuntimeAndFunctionType_,
        FunctionProvenance_,
        MiddlewareSpecs_
      >,
    ...options: MiddlewareAttachment.Args<NoInfer<MiddlewareSpec_>>
  ): FunctionSpec<
    RuntimeAndFunctionType_,
    FunctionVisibility_,
    Name_,
    FunctionProvenance_,
    MiddlewareSpecs_ | MiddlewareSpec_
  >;
}

/**
 * The bound for a type parameter that accepts any function spec. It carries
 * identity only; read a spec's fields through the type helpers in this module,
 * such as {@link Name} and {@link Args}.
 *
 * @internal
 */
export interface Any {
  readonly [TypeId]: TypeId;
}

/**
 * A function spec with its type parameters erased and its runtime fields
 * readable. Implementations annotate values with it; type parameters are
 * bounded by {@link Any} instead.
 *
 * @internal
 */
export interface AnyWithProps extends Props<
  RuntimeAndFunctionType.RuntimeAndFunctionType,
  FunctionVisibility,
  string,
  FunctionProvenance.FunctionProvenance,
  MiddlewareSpec.AnyMiddlewareSpec
> {}

/**
 * @internal
 */
export interface AnyConfect extends Props<
  RuntimeAndFunctionType.RuntimeAndFunctionType,
  FunctionVisibility,
  string,
  FunctionProvenance.AnyConfect,
  MiddlewareSpec.AnyMiddlewareSpec
> {}

/**
 * @internal
 */
export interface AnyConvex extends Props<
  RuntimeAndFunctionType.RuntimeAndFunctionType,
  FunctionVisibility,
  string,
  FunctionProvenance.AnyConvex,
  MiddlewareSpec.AnyMiddlewareSpec
> {}

/**
 * @internal
 */
export interface AnyWithPropsWithRuntime<
  Runtime extends RuntimeAndFunctionType.Runtime,
> extends Props<
  RuntimeAndFunctionType.WithRuntime<Runtime>,
  FunctionVisibility,
  string,
  FunctionProvenance.FunctionProvenance,
  MiddlewareSpec.AnyMiddlewareSpec
> {}

/**
 * @internal
 */
export interface AnyWithPropsWithFunctionType<
  RuntimeAndFunctionType_ extends RuntimeAndFunctionType.RuntimeAndFunctionType,
> extends Props<
  RuntimeAndFunctionType_,
  FunctionVisibility,
  string,
  FunctionProvenance.FunctionProvenance,
  MiddlewareSpec.AnyMiddlewareSpec
> {}

/**
 * @internal
 */
export interface AnyWithPropsWithFunctionProvenance<
  FunctionProvenance_ extends FunctionProvenance.FunctionProvenance,
> extends Props<
  RuntimeAndFunctionType.RuntimeAndFunctionType,
  FunctionVisibility,
  string,
  FunctionProvenance_,
  MiddlewareSpec.AnyMiddlewareSpec
> {}

/**
 * @internal
 */
export type GetRuntimeAndFunctionType<FunctionSpec_ extends Any> =
  FunctionSpec_ extends Props<
    infer RuntimeAndFunctionType_,
    infer _FunctionVisibility,
    infer _Name,
    infer _FunctionProvenance,
    infer _MiddlewareSpecs
  >
    ? RuntimeAndFunctionType_
    : never;

/**
 * @internal
 */
export type GetFunctionVisibility<FunctionSpec_ extends Any> =
  FunctionSpec_ extends Props<
    infer _RuntimeAndFunctionType,
    infer FunctionVisibility_,
    infer _Name,
    infer _FunctionProvenance,
    infer _MiddlewareSpecs
  >
    ? FunctionVisibility_
    : never;

/**
 * @internal
 */
export type GetFunctionProvenance<FunctionSpec_ extends Any> =
  FunctionSpec_ extends Props<
    infer _RuntimeAndFunctionType,
    infer _FunctionVisibility,
    infer _Name,
    infer FunctionProvenance_,
    infer _MiddlewareSpecs
  >
    ? FunctionProvenance_
    : never;

/**
 * @internal
 */
export type Name<FunctionSpec_ extends Any> =
  FunctionSpec_ extends Props<
    infer _RuntimeAndFunctionType,
    infer _FunctionVisibility,
    infer Name_,
    infer _FunctionProvenance,
    infer _MiddlewareSpecs
  >
    ? Name_
    : never;

/**
 * @internal
 */
export type MiddlewareSpecs<FunctionSpec_ extends Any> =
  FunctionSpec_ extends Props<
    infer _RuntimeAndFunctionType,
    infer _FunctionVisibility,
    infer _Name,
    infer _FunctionProvenance,
    infer MiddlewareSpecs_
  >
    ? MiddlewareSpecs_
    : never;

/**
 * The field map declared by a Confect-provenance spec.
 *
 * @internal
 */
export type ArgsFields<FunctionSpec_ extends Any> = FunctionSpec_ extends {
  readonly functionProvenance: {
    readonly _tag: "Confect";
    readonly "~ArgsFields": infer ArgsFields_ extends
      FunctionProvenance.ArgsFields;
  };
}
  ? ArgsFields_
  : FunctionSpec_ extends {
        readonly functionProvenance: { readonly _tag: "Confect" };
      }
    ? FunctionProvenance.ArgsFields
    : never;

/**
 * The args schema assembled from a Confect-provenance spec's field map.
 *
 * @internal
 */
export type ArgsSchema<FunctionSpec_ extends Any> = FunctionSpec_ extends {
  readonly functionProvenance: {
    readonly _tag: "Confect";
    readonly "~ArgsFields": infer ArgsFields_ extends
      FunctionProvenance.ArgsFields;
  };
}
  ? Schema.Struct<ArgsFields_>
  : FunctionSpec_ extends {
        readonly functionProvenance: {
          readonly _tag: "Confect";
          readonly args: infer ArgsSchema_ extends
            FunctionProvenance.AnyArgsSchema;
        };
      }
    ? ArgsSchema_
    : never;

/**
 * @internal
 */
export type ReturnsSchema<FunctionSpec_ extends Any> = FunctionSpec_ extends {
  readonly functionProvenance: {
    readonly _tag: "Confect";
    readonly returns: infer ReturnsSchema_ extends Schema.Codec<any, any>;
  };
}
  ? ReturnsSchema_
  : never;

/**
 * @internal
 */
export type ErrorSchema<FunctionSpec_ extends Any> = FunctionSpec_ extends {
  readonly functionProvenance: {
    readonly _tag: "Confect";
    readonly error?: infer ErrorSchema_;
  };
}
  ? Extract<ErrorSchema_, Schema.Codec<any, any>>
  : never;

/**
 * @internal
 */
export type Args<FunctionSpec_ extends Any> = FunctionSpec_ extends {
  readonly functionProvenance: { readonly _tag: "Confect" };
}
  ? ArgsSchema<FunctionSpec_>["Type"]
  : GetFunctionProvenance<FunctionSpec_> extends FunctionProvenance.Convex<
        infer Args_,
        any
      >
    ? Args_
    : never;

/**
 * @internal
 */
export type Returns<FunctionSpec_ extends Any> = FunctionSpec_ extends {
  readonly functionProvenance: { readonly _tag: "Confect" };
}
  ? ReturnsSchema<FunctionSpec_>["Type"]
  : GetFunctionProvenance<FunctionSpec_> extends FunctionProvenance.Convex<
        DefaultFunctionArgs,
        infer Returns_
      >
    ? Awaited<Returns_>
    : never;

/**
 * @internal
 */
export type EncodedArgs<FunctionSpec_ extends Any> = FunctionSpec_ extends {
  readonly functionProvenance: { readonly _tag: "Confect" };
}
  ? ArgsSchema<FunctionSpec_>["Encoded"]
  : GetFunctionProvenance<FunctionSpec_> extends FunctionProvenance.Convex<
        infer Args_,
        any
      >
    ? Args_
    : never;

/**
 * @internal
 */
export type EncodedReturns<FunctionSpec_ extends Any> = FunctionSpec_ extends {
  readonly functionProvenance: { readonly _tag: "Confect" };
}
  ? ReturnsSchema<FunctionSpec_>["Encoded"]
  : GetFunctionProvenance<FunctionSpec_> extends FunctionProvenance.Convex<
        DefaultFunctionArgs,
        infer Returns_
      >
    ? Returns_
    : never;

/**
 * @internal
 */
export type Error<FunctionSpec_ extends Any> =
  ErrorSchema<FunctionSpec_>["Type"];

/**
 * @internal
 */
export type EncodedError<FunctionSpec_ extends Any> =
  ErrorSchema<FunctionSpec_>["Encoded"];

/**
 * @internal
 */
export type WithName<FunctionSpec_ extends Any, Name_ extends string> = Extract<
  FunctionSpec_,
  { readonly name: Name_ }
>;

/**
 * @internal
 */
export type WithRuntimeAndFunctionType<
  FunctionSpec_ extends Any,
  RuntimeAndFunctionType_ extends RuntimeAndFunctionType.RuntimeAndFunctionType,
> = Extract<
  FunctionSpec_,
  { readonly runtimeAndFunctionType: RuntimeAndFunctionType_ }
>;

/**
 * @internal
 */
export type WithFunctionType<
  FunctionSpec_ extends Any,
  FunctionType_ extends FunctionType,
> = Extract<
  FunctionSpec_,
  { readonly runtimeAndFunctionType: { readonly functionType: FunctionType_ } }
>;

/**
 * @internal
 */
export type WithFunctionProvenance<
  FunctionSpec_ extends Any,
  FunctionProvenance_ extends FunctionProvenance.FunctionProvenance,
> = Extract<
  FunctionSpec_,
  { readonly functionProvenance: FunctionProvenance_ }
>;

/**
 * @internal
 */
export type WithoutName<
  FunctionSpec_ extends Any,
  Name_ extends Name<FunctionSpec_>,
> = Exclude<FunctionSpec_, { readonly name: Name_ }>;

class FunctionSpecProto<
  RuntimeAndFunctionType_ extends RuntimeAndFunctionType.RuntimeAndFunctionType,
  FunctionVisibility_ extends FunctionVisibility,
  Name_ extends string,
  FunctionProvenance_ extends FunctionProvenance.FunctionProvenance,
  MiddlewareSpecs_ extends MiddlewareSpec.AnyMiddlewareSpec = never,
> implements FunctionSpec<
  RuntimeAndFunctionType_,
  FunctionVisibility_,
  Name_,
  FunctionProvenance_,
  MiddlewareSpecs_
> {
  constructor(
    readonly runtimeAndFunctionType: RuntimeAndFunctionType_,
    readonly functionVisibility: FunctionVisibility_,
    readonly name: Name_,
    readonly functionProvenance: FunctionProvenance_,
    readonly middlewareAttachments: ReadonlyArray<
      MiddlewareAttachment.MiddlewareAttachment<MiddlewareSpecs_>
    >,
  ) {}

  get [TypeId](): TypeId {
    return TypeId;
  }

  get middlewareSpecs(): ReadonlyArray<MiddlewareSpecs_> {
    return MiddlewareAttachment.specs(this.middlewareAttachments);
  }

  middleware<MiddlewareSpec_ extends MiddlewareSpec.AnyMiddlewareSpec>(
    middlewareSpec: MiddlewareSpec_ &
      MiddlewareSpec.ValidateFunctionAttach<
        MiddlewareSpec_,
        RuntimeAndFunctionType_,
        FunctionProvenance_,
        MiddlewareSpecs_
      >,
    ...options: MiddlewareAttachment.Args<NoInfer<MiddlewareSpec_>>
  ): FunctionSpec<
    RuntimeAndFunctionType_,
    FunctionVisibility_,
    Name_,
    FunctionProvenance_,
    MiddlewareSpecs_ | MiddlewareSpec_
  >;
  middleware(
    this: AnyWithProps,
    middlewareSpec: MiddlewareSpec.AnyMiddlewareSpec,
    ...options: ReadonlyArray<unknown>
  ): AnyWithProps {
    if (this.functionProvenance._tag === "Convex") {
      throw new Error(
        `Plain Convex function "${this.name}" cannot have middleware`,
      );
    }
    const functionType = this.runtimeAndFunctionType.functionType;
    if (!middlewareSpec.functionTypes[functionType]) {
      throw new Error(
        `Middleware "${middlewareSpec.key}" does not declare function type "${functionType}" of function "${this.name}"`,
      );
    }
    if (
      !("options" in middlewareSpec) &&
      Array.some(
        this.middlewareAttachments,
        ({ spec }) => spec.key === middlewareSpec.key,
      )
    ) {
      throw new Error(
        `Middleware "${middlewareSpec.key}" is already attached to function "${this.name}"`,
      );
    }

    return new FunctionSpecProto(
      this.runtimeAndFunctionType,
      this.functionVisibility,
      this.name,
      this.functionProvenance,
      [
        ...this.middlewareAttachments,
        { spec: middlewareSpec, options: options[0] },
      ],
    );
  }
}

const makeProto = <
  Runtime extends RuntimeAndFunctionType.RuntimeAndFunctionType,
  Visibility extends FunctionVisibility,
  Name_ extends string,
  Provenance extends FunctionProvenance.FunctionProvenance,
  Middleware extends MiddlewareSpec.AnyMiddlewareSpec = never,
>(
  fields: Pick<
    Props<Runtime, Visibility, Name_, Provenance, Middleware>,
    | "runtimeAndFunctionType"
    | "functionVisibility"
    | "name"
    | "functionProvenance"
    | "middlewareAttachments"
  >,
): FunctionSpec<Runtime, Visibility, Name_, Provenance, Middleware> =>
  new FunctionSpecProto(
    fields.runtimeAndFunctionType,
    fields.functionVisibility,
    fields.name,
    fields.functionProvenance,
    fields.middlewareAttachments,
  );

// oxlint-disable-next-line typescript/no-empty-object-type -- This is the inferred type of the empty fields literal; using ReturnType<typeof emptyArgs> in ref projections raised the small unfiltered probe from 307 to 442 instantiations.
type EmptyArgsFields = {};

const emptyArgs = (): EmptyArgsFields => ({});

interface Options {
  readonly name: string;
  readonly args?: () => FunctionProvenance.ArgsFields;
  readonly returns: () => Schema.Codec<any, any>;
  readonly error?: () => Schema.Codec<any, any>;
}

const make = <
  RuntimeAndFunctionType_ extends RuntimeAndFunctionType.RuntimeAndFunctionType,
  FunctionVisibility_ extends FunctionVisibility,
>(
  runtimeAndFunctionType: RuntimeAndFunctionType_,
  functionVisibility: FunctionVisibility_,
) => {
  function makeSpec<
    const Name_ extends string,
    const ArgsFields_ extends FunctionProvenance.ArgsFields,
    Returns_ extends Schema.Codec<any, any>,
    Error_ extends Schema.Codec<any, any> = never,
  >(options: {
    name: Name_;
    args: () => ArgsFields_;
    returns: () => Returns_;
    error?: () => Error_;
  }): FunctionSpec<
    RuntimeAndFunctionType_,
    FunctionVisibility_,
    Name_,
    FunctionProvenance.Confect<ArgsFields_, Returns_, Error_>
  >;
  function makeSpec<
    const Name_ extends string,
    Returns_ extends Schema.Codec<any, any>,
    Error_ extends Schema.Codec<any, any> = never,
  >(options: {
    name: Name_;
    args?: never;
    returns: () => Returns_;
    error?: () => Error_;
  }): FunctionSpec<
    RuntimeAndFunctionType_,
    FunctionVisibility_,
    Name_,
    FunctionProvenance.Confect<EmptyArgsFields, Returns_, Error_>
  >;
  function makeSpec({ name, args, returns, error }: Options) {
    validateConfectFunctionIdentifier(name);

    return makeProto({
      runtimeAndFunctionType,
      functionVisibility,
      name,
      functionProvenance: FunctionProvenance.Confect(
        args ?? emptyArgs,
        returns,
        error,
      ),
      middlewareAttachments: [],
    });
  }

  return makeSpec;
};

/**
 * `Schema.Struct` fields that must not declare `paginationOpts`. Used to reject
 * a user args schema that redeclares the field the paginated constructors add
 * themselves; the check reports at the `args` thunk with an unsatisfiable type
 * when violated.
 */
type ForbidPaginationOpts<
  UserArgsFields extends FunctionProvenance.ArgsFields,
> = "paginationOpts" extends keyof UserArgsFields
  ? { readonly paginationOpts: never }
  : unknown;

interface PaginatedOptions {
  readonly name: string;
  readonly args?: () => FunctionProvenance.ArgsFields;
  readonly item: () => Schema.Codec<any, any>;
  readonly error?: () => Schema.Codec<any, any>;
}

const makePaginated = <
  RuntimeAndFunctionType_ extends RuntimeAndFunctionType.RuntimeAndFunctionType,
  FunctionVisibility_ extends FunctionVisibility,
>(
  runtimeAndFunctionType: RuntimeAndFunctionType_,
  functionVisibility: FunctionVisibility_,
) => {
  function makeSpec<
    const Name_ extends string,
    const UserArgsFields_ extends FunctionProvenance.ArgsFields,
    Item_ extends Schema.Codec<any, any>,
    Error_ extends Schema.Codec<any, any> = never,
  >(options: {
    name: Name_;
    args: () => UserArgsFields_ & ForbidPaginationOpts<UserArgsFields_>;
    item: () => Item_;
    error?: () => Error_;
  }): FunctionSpec<
    RuntimeAndFunctionType_,
    FunctionVisibility_,
    Name_,
    FunctionProvenance.ConfectPaginated<UserArgsFields_, Item_, Error_>
  >;
  function makeSpec<
    const Name_ extends string,
    Item_ extends Schema.Codec<any, any>,
    Error_ extends Schema.Codec<any, any> = never,
  >(options: {
    name: Name_;
    args?: never;
    item: () => Item_;
    error?: () => Error_;
  }): FunctionSpec<
    RuntimeAndFunctionType_,
    FunctionVisibility_,
    Name_,
    FunctionProvenance.ConfectPaginated<EmptyArgsFields, Item_, Error_>
  >;
  function makeSpec({ name, args, item, error }: PaginatedOptions) {
    validateConfectFunctionIdentifier(name);

    return makeProto({
      runtimeAndFunctionType,
      functionVisibility,
      name,
      functionProvenance: FunctionProvenance.ConfectPaginated(
        args ?? emptyArgs,
        item,
        error,
      ),
      middlewareAttachments: [],
    });
  }

  return makeSpec;
};

/**
 * Declares a read-only query that clients can call or subscribe to in the
 * Convex runtime.
 *
 * **Example** (Declaring a query with a named argument)
 *
 * ```ts
 * import { FunctionSpec } from "@confect/core";
 * import * as Schema from "effect/Schema";
 *
 * const greet = FunctionSpec.publicQuery({
 *   name: "greet",
 *   args: () => ({ name: Schema.String }),
 *   returns: () => Schema.String,
 * });
 * ```
 *
 * @category Constructors
 *
 * @param options - The declaration's schema factories are lazy. Their codecs
 *   must encode to Convex values and require no services for encoding or
 *   decoding.
 * @param options.name - A non-reserved JavaScript identifier, local to its
 *   group.
 * @param options.args - A lazy `Schema.Struct` field map, not a schema; omit
 *   for no arguments.
 * @param options.returns - A lazy result codec; use `Schema.Null` for no
 *   result.
 * @param options.error - An optional lazy codec for typed handler failures.
 *
 * @returns A function spec. Call
 *   {@link FunctionSpec.middleware | .middleware()} to attach middleware before
 *   adding the spec to a group.
 *
 * @throws If the name is invalid or reserved.
 */
export const publicQuery = make(RuntimeAndFunctionType.ConvexQuery, "public");
/**
 * Declares a read-only query in the Convex runtime that only server-side
 * callers can invoke.
 *
 * @category Constructors
 *
 * @param options - The declaration's schema factories are lazy. Their codecs
 *   must encode to Convex values and require no services for encoding or
 *   decoding.
 * @param options.name - A non-reserved JavaScript identifier, local to its
 *   group.
 * @param options.args - A lazy `Schema.Struct` field map, not a schema; omit
 *   for no arguments.
 * @param options.returns - A lazy result codec; use `Schema.Null` for no
 *   result.
 * @param options.error - An optional lazy codec for typed handler failures.
 *
 * @returns A function spec. Call
 *   {@link FunctionSpec.middleware | .middleware()} to attach middleware before
 *   adding the spec to a group.
 *
 * @throws If the name is invalid or reserved.
 */
export const internalQuery = make(
  RuntimeAndFunctionType.ConvexQuery,
  "internal",
);
/**
 * Declares a query that clients can subscribe to one page at a time. Supply a
 * codec for a single item rather than for the entire page.
 *
 * **Details**
 *
 * Confect adds `paginationOpts` to the handler's arguments and wraps the item
 * codec in a pagination-result codec. Omitting `args` leaves only
 * `paginationOpts`. All schema factories are lazy; their codecs must encode to
 * Convex values without requiring services for encoding or decoding.
 *
 * @category Constructors
 *
 * @param options - The paginated function declaration.
 * @param options.name - A non-reserved JavaScript identifier, local to its
 *   group.
 * @param options.args - Optional lazy user-argument fields; must not include
 *   `paginationOpts`.
 * @param options.item - A lazy codec for one item in the returned page.
 * @param options.error - An optional lazy codec for typed handler failures.
 *
 * @returns A query spec whose handler returns a page with cursors and
 *   completion status. Call {@link FunctionSpec.middleware | .middleware()} to
 *   attach middleware before adding the spec to a group.
 *
 * @throws For an invalid or reserved name, or when composing args that
 *   redeclare `paginationOpts`.
 *
 * @see {@link publicQuery} for a query with an explicit result codec.
 */
export const publicPaginatedQuery = makePaginated(
  RuntimeAndFunctionType.ConvexQuery,
  "public",
);
/**
 * Declares a server-only query that returns a page of items and a cursor.
 * Supply the item codec rather than a codec for the entire page.
 *
 * **Details**
 *
 * Confect adds `paginationOpts` to the handler's arguments and wraps the item
 * codec in a pagination-result codec. Omitting `args` leaves only
 * `paginationOpts`. All schema factories are lazy; their codecs must encode to
 * Convex values without requiring services for encoding or decoding.
 *
 * @category Constructors
 *
 * @param options - The paginated function declaration.
 * @param options.name - A non-reserved JavaScript identifier, local to its
 *   group.
 * @param options.args - Optional lazy user-argument fields; must not include
 *   `paginationOpts`.
 * @param options.item - A lazy codec for one item in the returned page.
 * @param options.error - An optional lazy codec for typed handler failures.
 *
 * @returns A query spec whose handler returns a page with cursors and
 *   completion status. Call {@link FunctionSpec.middleware | .middleware()} to
 *   attach middleware before adding the spec to a group.
 *
 * @throws For an invalid or reserved name, or when composing args that
 *   redeclare `paginationOpts`.
 */
export const internalPaginatedQuery = makePaginated(
  RuntimeAndFunctionType.ConvexQuery,
  "internal",
);
/**
 * Declares a mutation that clients can call to write data in a Convex
 * transaction.
 *
 * @category Constructors
 *
 * @param options - The declaration's schema factories are lazy. Their codecs
 *   must encode to Convex values and require no services for encoding or
 *   decoding.
 * @param options.name - A non-reserved JavaScript identifier, local to its
 *   group.
 * @param options.args - A lazy `Schema.Struct` field map, not a schema; omit
 *   for no arguments.
 * @param options.returns - A lazy result codec; use `Schema.Null` for no
 *   result.
 * @param options.error - An optional lazy codec for typed handler failures.
 *
 * @returns A function spec. Call
 *   {@link FunctionSpec.middleware | .middleware()} to attach middleware before
 *   adding the spec to a group.
 *
 * @throws If the name is invalid or reserved.
 */
export const publicMutation = make(
  RuntimeAndFunctionType.ConvexMutation,
  "public",
);
/**
 * Declares a mutation that only server-side callers can invoke to write data in
 * a Convex transaction.
 *
 * @category Constructors
 *
 * @param options - The declaration's schema factories are lazy. Their codecs
 *   must encode to Convex values and require no services for encoding or
 *   decoding.
 * @param options.name - A non-reserved JavaScript identifier, local to its
 *   group.
 * @param options.args - A lazy `Schema.Struct` field map, not a schema; omit
 *   for no arguments.
 * @param options.returns - A lazy result codec; use `Schema.Null` for no
 *   result.
 * @param options.error - An optional lazy codec for typed handler failures.
 *
 * @returns A function spec. Call
 *   {@link FunctionSpec.middleware | .middleware()} to attach middleware before
 *   adding the spec to a group.
 *
 * @throws If the name is invalid or reserved.
 */
export const internalMutation = make(
  RuntimeAndFunctionType.ConvexMutation,
  "internal",
);
/**
 * Declares a client-callable action for work outside a database transaction in
 * the Convex runtime.
 *
 * @category Constructors
 *
 * @param options - The declaration's schema factories are lazy. Their codecs
 *   must encode to Convex values and require no services for encoding or
 *   decoding.
 * @param options.name - A non-reserved JavaScript identifier, local to its
 *   group.
 * @param options.args - A lazy `Schema.Struct` field map, not a schema; omit
 *   for no arguments.
 * @param options.returns - A lazy result codec; use `Schema.Null` for no
 *   result.
 * @param options.error - An optional lazy codec for typed handler failures.
 *
 * @returns A function spec. Call
 *   {@link FunctionSpec.middleware | .middleware()} to attach middleware before
 *   adding the spec to a group.
 *
 * @throws If the name is invalid or reserved.
 */
export const publicAction = make(RuntimeAndFunctionType.ConvexAction, "public");
/**
 * Declares a server-only action for work outside a database transaction in the
 * Convex runtime.
 *
 * @category Constructors
 *
 * @param options - The declaration's schema factories are lazy. Their codecs
 *   must encode to Convex values and require no services for encoding or
 *   decoding.
 * @param options.name - A non-reserved JavaScript identifier, local to its
 *   group.
 * @param options.args - A lazy `Schema.Struct` field map, not a schema; omit
 *   for no arguments.
 * @param options.returns - A lazy result codec; use `Schema.Null` for no
 *   result.
 * @param options.error - An optional lazy codec for typed handler failures.
 *
 * @returns A function spec. Call
 *   {@link FunctionSpec.middleware | .middleware()} to attach middleware before
 *   adding the spec to a group.
 *
 * @throws If the name is invalid or reserved.
 */
export const internalAction = make(
  RuntimeAndFunctionType.ConvexAction,
  "internal",
);

/**
 * Declares a client-callable action for the Node.js runtime. Add it to a group
 * created with `GroupSpec.makeNode()`.
 *
 * @category Constructors
 *
 * @param options - The declaration's schema factories are lazy. Their codecs
 *   must encode to Convex values and require no services for encoding or
 *   decoding.
 * @param options.name - A non-reserved JavaScript identifier, local to its
 *   group.
 * @param options.args - A lazy `Schema.Struct` field map, not a schema; omit
 *   for no arguments.
 * @param options.returns - A lazy result codec; use `Schema.Null` for no
 *   result.
 * @param options.error - An optional lazy codec for typed handler failures.
 *
 * @returns A function spec. Call
 *   {@link FunctionSpec.middleware | .middleware()} to attach middleware before
 *   adding the spec to a group.
 *
 * @throws If the name is invalid or reserved.
 */
export const publicNodeAction = make(
  RuntimeAndFunctionType.NodeAction,
  "public",
);
/**
 * Declares a server-only action for the Node.js runtime. Add it to a group
 * created with `GroupSpec.makeNode()`.
 *
 * @category Constructors
 *
 * @param options - The declaration's schema factories are lazy. Their codecs
 *   must encode to Convex values and require no services for encoding or
 *   decoding.
 * @param options.name - A non-reserved JavaScript identifier, local to its
 *   group.
 * @param options.args - A lazy `Schema.Struct` field map, not a schema; omit
 *   for no arguments.
 * @param options.returns - A lazy result codec; use `Schema.Null` for no
 *   result.
 * @param options.error - An optional lazy codec for typed handler failures.
 *
 * @returns A function spec. Call
 *   {@link FunctionSpec.middleware | .middleware()} to attach middleware before
 *   adding the spec to a group.
 *
 * @throws If the name is invalid or reserved.
 */
export const internalNodeAction = make(
  RuntimeAndFunctionType.NodeAction,
  "internal",
);

type MatchingRegisteredFunction<
  RuntimeAndFunctionType_ extends RuntimeAndFunctionType.RuntimeAndFunctionType,
  FunctionVisibility_ extends FunctionVisibility,
> =
  RuntimeAndFunctionType.GetFunctionType<RuntimeAndFunctionType_> extends "query"
    ? RegisteredQuery<FunctionVisibility_, never, any>
    : RuntimeAndFunctionType.GetFunctionType<RuntimeAndFunctionType_> extends "mutation"
      ? RegisteredMutation<FunctionVisibility_, never, any>
      : RuntimeAndFunctionType.GetFunctionType<RuntimeAndFunctionType_> extends "action"
        ? RegisteredAction<FunctionVisibility_, never, any>
        : never;

type ExtractArgs<F> =
  F extends RegisteredQuery<
    FunctionVisibility,
    infer A extends DefaultFunctionArgs,
    any
  >
    ? A
    : F extends RegisteredMutation<
          FunctionVisibility,
          infer A extends DefaultFunctionArgs,
          any
        >
      ? A
      : F extends RegisteredAction<
            FunctionVisibility,
            infer A extends DefaultFunctionArgs,
            any
          >
        ? A
        : never;

type ExtractReturns<F> =
  F extends RegisteredQuery<FunctionVisibility, never, infer R>
    ? R
    : F extends RegisteredMutation<FunctionVisibility, never, infer R>
      ? R
      : F extends RegisteredAction<FunctionVisibility, never, infer R>
        ? R
        : never;

const makeConvex =
  <
    RuntimeAndFunctionType_ extends
      RuntimeAndFunctionType.RuntimeAndFunctionType,
    FunctionVisibility_ extends FunctionVisibility,
  >(
    runtimeAndFunctionType: RuntimeAndFunctionType_,
    functionVisibility: FunctionVisibility_,
  ) =>
  <
    F extends MatchingRegisteredFunction<
      RuntimeAndFunctionType_,
      FunctionVisibility_
    >,
  >() =>
  <const Name_ extends string>(
    name: Name_,
  ): FunctionSpec<
    RuntimeAndFunctionType_,
    FunctionVisibility_,
    Name_,
    FunctionProvenance.Convex<ExtractArgs<F>, ExtractReturns<F>>
  > => {
    validateConfectFunctionIdentifier(name);

    return makeProto({
      runtimeAndFunctionType,
      functionVisibility,
      name,
      functionProvenance: FunctionProvenance.Convex<
        ExtractArgs<F>,
        ExtractReturns<F>
      >(),
      middlewareAttachments: [],
    });
  };

/**
 * Creates a spec factory for a client-callable Convex query. Call
 * `convexPublicQuery<typeof registeredFunction>()("name")` to infer its
 * arguments and result without importing the handler at runtime. Pass the
 * registered query of the matching visibility to `FunctionImpl.make` in the
 * implementation module.
 *
 * @category Constructors
 *
 * @returns A function that takes the local name and returns a spec for the
 *   registered query. Confect uses the handler unchanged, without Effect codec
 *   conversion or Confect middleware.
 *
 * @throws If the supplied name is invalid or reserved.
 */
export const convexPublicQuery = makeConvex(
  RuntimeAndFunctionType.ConvexQuery,
  "public",
);
/**
 * Creates a spec factory for a server-only Convex query. Call
 * `convexInternalQuery<typeof registeredFunction>()("name")` to infer its
 * arguments and result without importing the handler at runtime. Pass the
 * registered query of the matching visibility to `FunctionImpl.make` in the
 * implementation module.
 *
 * @category Constructors
 *
 * @returns A function that takes the local name and returns a spec for the
 *   registered query. Confect uses the handler unchanged, without Effect codec
 *   conversion or Confect middleware.
 *
 * @throws If the supplied name is invalid or reserved.
 */
export const convexInternalQuery = makeConvex(
  RuntimeAndFunctionType.ConvexQuery,
  "internal",
);
/**
 * Creates a spec factory for a client-callable Convex mutation. Call
 * `convexPublicMutation<typeof registeredFunction>()("name")` to infer its
 * arguments and result without importing the handler at runtime. Pass the
 * registered mutation of the matching visibility to `FunctionImpl.make` in the
 * implementation module.
 *
 * @category Constructors
 *
 * @returns A function that takes the local name and returns a spec for the
 *   registered mutation. Confect uses the handler unchanged, without Effect
 *   codec conversion or Confect middleware.
 *
 * @throws If the supplied name is invalid or reserved.
 */
export const convexPublicMutation = makeConvex(
  RuntimeAndFunctionType.ConvexMutation,
  "public",
);
/**
 * Creates a spec factory for a server-only Convex mutation. Call
 * `convexInternalMutation<typeof registeredFunction>()("name")` to infer its
 * arguments and result without importing the handler at runtime. Pass the
 * registered mutation of the matching visibility to `FunctionImpl.make` in the
 * implementation module.
 *
 * @category Constructors
 *
 * @returns A function that takes the local name and returns a spec for the
 *   registered mutation. Confect uses the handler unchanged, without Effect
 *   codec conversion or Confect middleware.
 *
 * @throws If the supplied name is invalid or reserved.
 */
export const convexInternalMutation = makeConvex(
  RuntimeAndFunctionType.ConvexMutation,
  "internal",
);
/**
 * Creates a spec factory for a client-callable Convex action. Call
 * `convexPublicAction<typeof registeredFunction>()("name")` to infer its
 * arguments and result without importing the handler at runtime. Pass the
 * registered action of the matching visibility to `FunctionImpl.make` in the
 * implementation module.
 *
 * @category Constructors
 *
 * @returns A function that takes the local name and returns a spec for the
 *   registered action. Confect uses the handler unchanged, without Effect codec
 *   conversion or Confect middleware.
 *
 * @throws If the supplied name is invalid or reserved.
 */
export const convexPublicAction = makeConvex(
  RuntimeAndFunctionType.ConvexAction,
  "public",
);
/**
 * Creates a spec factory for a server-only Convex action. Call
 * `convexInternalAction<typeof registeredFunction>()("name")` to infer its
 * arguments and result without importing the handler at runtime. Pass the
 * registered action of the matching visibility to `FunctionImpl.make` in the
 * implementation module.
 *
 * @category Constructors
 *
 * @returns A function that takes the local name and returns a spec for the
 *   registered action. Confect uses the handler unchanged, without Effect codec
 *   conversion or Confect middleware.
 *
 * @throws If the supplied name is invalid or reserved.
 */
export const convexInternalAction = makeConvex(
  RuntimeAndFunctionType.ConvexAction,
  "internal",
);
/**
 * Creates a spec factory for a client-callable Convex Node.js action. Call
 * `convexPublicNodeAction<typeof registeredFunction>()("name")` to infer its
 * arguments and result without importing the handler at runtime. Pass the
 * registered Node.js action of the matching visibility to `FunctionImpl.make`
 * in the implementation module. Add the spec to a group created with
 * `GroupSpec.makeNode()`.
 *
 * @category Constructors
 *
 * @returns A function that takes the local name and returns a spec for the
 *   registered Node.js action. Confect uses the handler unchanged, without
 *   Effect codec conversion or Confect middleware.
 *
 * @throws If the supplied name is invalid or reserved.
 */
export const convexPublicNodeAction = makeConvex(
  RuntimeAndFunctionType.NodeAction,
  "public",
);
/**
 * Creates a spec factory for a server-only Convex Node.js action. Call
 * `convexInternalNodeAction<typeof registeredFunction>()("name")` to infer its
 * arguments and result without importing the handler at runtime. Pass the
 * registered Node.js action of the matching visibility to `FunctionImpl.make`
 * in the implementation module. Add the spec to a group created with
 * `GroupSpec.makeNode()`.
 *
 * @category Constructors
 *
 * @returns A function that takes the local name and returns a spec for the
 *   registered Node.js action. Confect uses the handler unchanged, without
 *   Effect codec conversion or Confect middleware.
 *
 * @throws If the supplied name is invalid or reserved.
 */
export const convexInternalNodeAction = makeConvex(
  RuntimeAndFunctionType.NodeAction,
  "internal",
);
