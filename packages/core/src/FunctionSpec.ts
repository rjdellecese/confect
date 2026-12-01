import * as Array from "effect/Array";
import * as MiddlewareAttachment from "./MiddlewareAttachment";
import type {
  DefaultFunctionArgs,
  FunctionType as ConvexFunctionType,
  FunctionVisibility as ConvexFunctionVisibility,
  RegisteredAction,
  RegisteredMutation,
  RegisteredQuery,
} from "convex/server";
import type * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";
import * as FunctionProvenance_ from "./FunctionProvenance";
import { validateConfectFunctionIdentifier } from "./Identifier";
import type * as MiddlewareSpec from "./MiddlewareSpec";
import * as RuntimeAndFunctionType_ from "./RuntimeAndFunctionType";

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
  RuntimeAndFunctionType__ extends
    RuntimeAndFunctionType_.RuntimeAndFunctionType,
  FunctionVisibility_ extends ConvexFunctionVisibility,
  Name_ extends string,
  FunctionProvenance extends FunctionProvenance_.FunctionProvenance,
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
  readonly runtimeAndFunctionType: RuntimeAndFunctionType__;
  /**
   * Whether the function is public or internal in its declaring application or
   * component.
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
  readonly functionProvenance: FunctionProvenance;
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
 * A public application function is client-callable. A public component function
 * is exported to its caller's backend, not to frontend clients. Internal
 * component functions are absent from the bound contract.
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
  RuntimeAndFunctionType__ extends
    RuntimeAndFunctionType_.RuntimeAndFunctionType,
  FunctionVisibility_ extends ConvexFunctionVisibility,
  Name_ extends string,
  FunctionProvenance extends FunctionProvenance_.FunctionProvenance,
  MiddlewareSpecs_ extends MiddlewareSpec.AnyMiddlewareSpec = never,
> extends Props<
  RuntimeAndFunctionType__,
  FunctionVisibility_,
  Name_,
  FunctionProvenance,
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
        RuntimeAndFunctionType__,
        FunctionProvenance,
        MiddlewareSpecs_
      >,
    ...options: MiddlewareAttachment.Args<NoInfer<MiddlewareSpec_>>
  ): FunctionSpec<
    RuntimeAndFunctionType__,
    FunctionVisibility_,
    Name_,
    FunctionProvenance,
    MiddlewareSpecs_ | MiddlewareSpec_
  >;
}

/**
 * @internal
 */
export interface Any {
  readonly [TypeId]: TypeId;
}

/**
 * @internal
 */
export interface AnyWithProps extends Props<
  RuntimeAndFunctionType_.RuntimeAndFunctionType,
  ConvexFunctionVisibility,
  string,
  FunctionProvenance_.FunctionProvenance,
  MiddlewareSpec.AnyMiddlewareSpec
> {}

/**
 * @internal
 */
export interface AnyConfect extends Props<
  RuntimeAndFunctionType_.RuntimeAndFunctionType,
  ConvexFunctionVisibility,
  string,
  FunctionProvenance_.AnyConfect,
  MiddlewareSpec.AnyMiddlewareSpec
> {}

/**
 * @internal
 */
export interface AnyConvex extends Props<
  RuntimeAndFunctionType_.RuntimeAndFunctionType,
  ConvexFunctionVisibility,
  string,
  FunctionProvenance_.AnyConvex,
  MiddlewareSpec.AnyMiddlewareSpec
> {}

/**
 * @internal
 */
export interface AnyWithRuntime<
  Runtime extends RuntimeAndFunctionType_.Runtime,
> extends Props<
  RuntimeAndFunctionType_.WithRuntime<Runtime>,
  ConvexFunctionVisibility,
  string,
  FunctionProvenance_.FunctionProvenance,
  MiddlewareSpec.AnyMiddlewareSpec
> {}

/**
 * @internal
 */
export interface AnyWithRuntimeAndFunctionType<
  RuntimeAndFunctionType__ extends
    RuntimeAndFunctionType_.RuntimeAndFunctionType,
> extends Props<
  RuntimeAndFunctionType__,
  ConvexFunctionVisibility,
  string,
  FunctionProvenance_.FunctionProvenance,
  MiddlewareSpec.AnyMiddlewareSpec
> {}

/**
 * @internal
 */
export type RuntimeAndFunctionType<FunctionSpec_ extends AnyWithProps> =
  FunctionSpec_["runtimeAndFunctionType"];

/**
 * @internal
 */
export type FunctionType<FunctionSpec_ extends AnyWithProps> =
  RuntimeAndFunctionType_.FunctionType<RuntimeAndFunctionType<FunctionSpec_>>;

/**
 * @internal
 */
export type FunctionVisibility<FunctionSpec_ extends AnyWithProps> =
  FunctionSpec_["functionVisibility"];

type FunctionProvenanceOf<FunctionSpec_ extends AnyWithProps> =
  FunctionSpec_["functionProvenance"];

/**
 * @internal
 */
export type { FunctionProvenanceOf as FunctionProvenance };

/**
 * @internal
 */
export type Name<FunctionSpec_ extends AnyWithProps> = FunctionSpec_["name"];

/**
 * @internal
 */
export type MiddlewareSpecs<FunctionSpec_ extends AnyWithProps> =
  FunctionSpec_["middlewareSpecs"][number];

/**
 * The field map declared by a Confect-provenance spec.
 *
 * @internal
 */
export type ArgsFields<FunctionSpec_ extends AnyWithProps> =
  FunctionSpec_ extends {
    readonly functionProvenance: {
      readonly _tag: "Confect";
      readonly "~ArgsFields": infer ArgsFields_ extends
        FunctionProvenance_.ArgsFields;
    };
  }
    ? ArgsFields_
    : FunctionSpec_ extends {
          readonly functionProvenance: { readonly _tag: "Confect" };
        }
      ? FunctionProvenance_.ArgsFields
      : never;

/**
 * The args schema assembled from a Confect-provenance spec's field map.
 *
 * @internal
 */
export type ArgsSchema<FunctionSpec_ extends AnyWithProps> =
  FunctionSpec_ extends {
    readonly functionProvenance: {
      readonly _tag: "Confect";
      readonly "~ArgsFields": infer ArgsFields_ extends
        FunctionProvenance_.ArgsFields;
    };
  }
    ? Schema.Struct<ArgsFields_>
    : FunctionSpec_ extends {
          readonly functionProvenance: {
            readonly _tag: "Confect";
            readonly args: infer ArgsSchema_ extends
              FunctionProvenance_.AnyArgsSchema;
          };
        }
      ? ArgsSchema_
      : never;

/**
 * @internal
 */
export type ReturnsSchema<FunctionSpec_ extends AnyWithProps> =
  FunctionSpec_ extends {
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
export type ErrorSchema<FunctionSpec_ extends AnyWithProps> =
  FunctionSpec_ extends {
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
export type Args<FunctionSpec_ extends AnyWithProps> = FunctionSpec_ extends {
  readonly functionProvenance: { readonly _tag: "Confect" };
}
  ? ArgsSchema<FunctionSpec_>["Type"]
  : FunctionProvenanceOf<FunctionSpec_> extends FunctionProvenance_.Convex<
        infer Args_,
        any
      >
    ? Args_
    : never;

/**
 * @internal
 */
export type Returns<FunctionSpec_ extends AnyWithProps> =
  FunctionSpec_ extends {
    readonly functionProvenance: { readonly _tag: "Confect" };
  }
    ? ReturnsSchema<FunctionSpec_>["Type"]
    : FunctionProvenanceOf<FunctionSpec_> extends FunctionProvenance_.Convex<
          DefaultFunctionArgs,
          infer Returns_
        >
      ? Awaited<Returns_>
      : never;

/**
 * @internal
 */
export type EncodedArgs<FunctionSpec_ extends AnyWithProps> =
  FunctionSpec_ extends {
    readonly functionProvenance: { readonly _tag: "Confect" };
  }
    ? ArgsSchema<FunctionSpec_>["Encoded"]
    : FunctionProvenanceOf<FunctionSpec_> extends FunctionProvenance_.Convex<
          infer Args_,
          any
        >
      ? Args_
      : never;

/**
 * @internal
 */
export type EncodedReturns<FunctionSpec_ extends AnyWithProps> =
  FunctionSpec_ extends {
    readonly functionProvenance: { readonly _tag: "Confect" };
  }
    ? ReturnsSchema<FunctionSpec_>["Encoded"]
    : FunctionProvenanceOf<FunctionSpec_> extends FunctionProvenance_.Convex<
          DefaultFunctionArgs,
          infer Returns_
        >
      ? Returns_
      : never;

/**
 * @internal
 */
export type Error<FunctionSpec_ extends AnyWithProps> =
  ErrorSchema<FunctionSpec_>["Type"];

/**
 * @internal
 */
export type EncodedError<FunctionSpec_ extends AnyWithProps> =
  ErrorSchema<FunctionSpec_>["Encoded"];

/**
 * @internal
 */
export type WithName<
  FunctionSpec_ extends AnyWithProps,
  Name_ extends string,
> = Extract<FunctionSpec_, { readonly name: Name_ }>;

/**
 * @internal
 */
export type WithRuntimeAndFunctionType<
  FunctionSpec_ extends AnyWithProps,
  RuntimeAndFunctionType__ extends
    RuntimeAndFunctionType_.RuntimeAndFunctionType,
> = Extract<
  FunctionSpec_,
  { readonly runtimeAndFunctionType: RuntimeAndFunctionType__ }
>;

/**
 * @internal
 */
export type WithFunctionType<
  FunctionSpec_ extends AnyWithProps,
  FunctionType_ extends ConvexFunctionType,
> = Extract<
  FunctionSpec_,
  { readonly runtimeAndFunctionType: { readonly functionType: FunctionType_ } }
>;

/**
 * @internal
 */
export type WithFunctionProvenance<
  FunctionSpec_ extends AnyWithProps,
  FunctionProvenance extends FunctionProvenance_.FunctionProvenance,
> = Extract<FunctionSpec_, { readonly functionProvenance: FunctionProvenance }>;

/**
 * @internal
 */
export type ExcludeName<
  FunctionSpec_ extends AnyWithProps,
  Name_ extends Name<FunctionSpec_>,
> = Exclude<FunctionSpec_, { readonly name: Name_ }>;

class FunctionSpecProto<
  RuntimeAndFunctionType__ extends
    RuntimeAndFunctionType_.RuntimeAndFunctionType,
  FunctionVisibility_ extends ConvexFunctionVisibility,
  Name_ extends string,
  FunctionProvenance extends FunctionProvenance_.FunctionProvenance,
  MiddlewareSpecs_ extends MiddlewareSpec.AnyMiddlewareSpec = never,
> implements FunctionSpec<
  RuntimeAndFunctionType__,
  FunctionVisibility_,
  Name_,
  FunctionProvenance,
  MiddlewareSpecs_
> {
  constructor(
    readonly runtimeAndFunctionType: RuntimeAndFunctionType__,
    readonly functionVisibility: FunctionVisibility_,
    readonly name: Name_,
    readonly functionProvenance: FunctionProvenance,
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
        RuntimeAndFunctionType__,
        FunctionProvenance,
        MiddlewareSpecs_
      >,
    ...options: MiddlewareAttachment.Args<NoInfer<MiddlewareSpec_>>
  ): FunctionSpec<
    RuntimeAndFunctionType__,
    FunctionVisibility_,
    Name_,
    FunctionProvenance,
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
  Runtime extends RuntimeAndFunctionType_.RuntimeAndFunctionType,
  Visibility extends ConvexFunctionVisibility,
  Name_ extends string,
  Provenance extends FunctionProvenance_.FunctionProvenance,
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
  readonly args?: () => FunctionProvenance_.ArgsFields;
  readonly returns: () => Schema.Codec<any, any>;
  readonly error?: () => Schema.Codec<any, any>;
}

const make = <
  RuntimeAndFunctionType__ extends
    RuntimeAndFunctionType_.RuntimeAndFunctionType,
  FunctionVisibility_ extends ConvexFunctionVisibility,
>(
  runtimeAndFunctionType: RuntimeAndFunctionType__,
  functionVisibility: FunctionVisibility_,
) => {
  function makeSpec<
    const Name_ extends string,
    const ArgsFields_ extends FunctionProvenance_.ArgsFields,
    Returns_ extends Schema.Codec<any, any>,
    Error_ extends Schema.Codec<any, any> = never,
  >(options: {
    name: Name_;
    args: () => ArgsFields_;
    returns: () => Returns_;
    error?: () => Error_;
  }): FunctionSpec<
    RuntimeAndFunctionType__,
    FunctionVisibility_,
    Name_,
    FunctionProvenance_.Confect<ArgsFields_, Returns_, Error_>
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
    RuntimeAndFunctionType__,
    FunctionVisibility_,
    Name_,
    FunctionProvenance_.Confect<EmptyArgsFields, Returns_, Error_>
  >;
  function makeSpec({ name, args, returns, error }: Options) {
    validateConfectFunctionIdentifier(name);

    return makeProto({
      runtimeAndFunctionType,
      functionVisibility,
      name,
      functionProvenance: FunctionProvenance_.Confect(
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
  UserArgsFields extends FunctionProvenance_.ArgsFields,
> = "paginationOpts" extends keyof UserArgsFields
  ? { readonly paginationOpts: never }
  : unknown;

interface PaginatedOptions {
  readonly name: string;
  readonly args?: () => FunctionProvenance_.ArgsFields;
  readonly item: () => Schema.Codec<any, any>;
  readonly error?: () => Schema.Codec<any, any>;
}

const makePaginated = <
  RuntimeAndFunctionType__ extends
    RuntimeAndFunctionType_.RuntimeAndFunctionType,
  FunctionVisibility_ extends ConvexFunctionVisibility,
>(
  runtimeAndFunctionType: RuntimeAndFunctionType__,
  functionVisibility: FunctionVisibility_,
) => {
  function makeSpec<
    const Name_ extends string,
    const UserArgsFields_ extends FunctionProvenance_.ArgsFields,
    Item_ extends Schema.Codec<any, any>,
    Error_ extends Schema.Codec<any, any> = never,
  >(options: {
    name: Name_;
    args: () => UserArgsFields_ & ForbidPaginationOpts<UserArgsFields_>;
    item: () => Item_;
    error?: () => Error_;
  }): FunctionSpec<
    RuntimeAndFunctionType__,
    FunctionVisibility_,
    Name_,
    FunctionProvenance_.ConfectPaginated<UserArgsFields_, Item_, Error_>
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
    RuntimeAndFunctionType__,
    FunctionVisibility_,
    Name_,
    FunctionProvenance_.ConfectPaginated<EmptyArgsFields, Item_, Error_>
  >;
  function makeSpec({ name, args, item, error }: PaginatedOptions) {
    validateConfectFunctionIdentifier(name);

    return makeProto({
      runtimeAndFunctionType,
      functionVisibility,
      name,
      functionProvenance: FunctionProvenance_.ConfectPaginated(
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
 * Declares a public read-only query in the Convex runtime. Application clients
 * can call or subscribe to queries exposed by the application.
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
export const publicQuery = make(RuntimeAndFunctionType_.ConvexQuery, "public");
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
  RuntimeAndFunctionType_.ConvexQuery,
  "internal",
);
/**
 * Declares a public paginated query. Application clients can subscribe one page
 * at a time. Supply a codec for a single item rather than for the entire page.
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
  RuntimeAndFunctionType_.ConvexQuery,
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
  RuntimeAndFunctionType_.ConvexQuery,
  "internal",
);
/**
 * Declares a public mutation that writes data in a Convex transaction.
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
  RuntimeAndFunctionType_.ConvexMutation,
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
  RuntimeAndFunctionType_.ConvexMutation,
  "internal",
);
/**
 * Declares a public action for work outside a database transaction in the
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
export const publicAction = make(
  RuntimeAndFunctionType_.ConvexAction,
  "public",
);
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
  RuntimeAndFunctionType_.ConvexAction,
  "internal",
);

/**
 * Declares a public action for the Node.js runtime. Add it to a group created
 * with `GroupSpec.makeNode()`.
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
  RuntimeAndFunctionType_.NodeAction,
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
  RuntimeAndFunctionType_.NodeAction,
  "internal",
);

type MatchingRegisteredFunction<
  RuntimeAndFunctionType__ extends
    RuntimeAndFunctionType_.RuntimeAndFunctionType,
  FunctionVisibility_ extends ConvexFunctionVisibility,
> =
  RuntimeAndFunctionType_.FunctionType<RuntimeAndFunctionType__> extends "query"
    ? RegisteredQuery<FunctionVisibility_, never, any>
    : RuntimeAndFunctionType_.FunctionType<RuntimeAndFunctionType__> extends "mutation"
      ? RegisteredMutation<FunctionVisibility_, never, any>
      : RuntimeAndFunctionType_.FunctionType<RuntimeAndFunctionType__> extends "action"
        ? RegisteredAction<FunctionVisibility_, never, any>
        : never;

type ExtractArgs<F> =
  F extends RegisteredQuery<
    ConvexFunctionVisibility,
    infer A extends DefaultFunctionArgs,
    any
  >
    ? A
    : F extends RegisteredMutation<
          ConvexFunctionVisibility,
          infer A extends DefaultFunctionArgs,
          any
        >
      ? A
      : F extends RegisteredAction<
            ConvexFunctionVisibility,
            infer A extends DefaultFunctionArgs,
            any
          >
        ? A
        : never;

type ExtractReturns<F> =
  F extends RegisteredQuery<ConvexFunctionVisibility, never, infer R>
    ? R
    : F extends RegisteredMutation<ConvexFunctionVisibility, never, infer R>
      ? R
      : F extends RegisteredAction<ConvexFunctionVisibility, never, infer R>
        ? R
        : never;

const makeConvex =
  <
    RuntimeAndFunctionType__ extends
      RuntimeAndFunctionType_.RuntimeAndFunctionType,
    FunctionVisibility_ extends ConvexFunctionVisibility,
  >(
    runtimeAndFunctionType: RuntimeAndFunctionType__,
    functionVisibility: FunctionVisibility_,
  ) =>
  <
    F extends MatchingRegisteredFunction<
      RuntimeAndFunctionType__,
      FunctionVisibility_
    >,
  >() =>
  <const Name_ extends string>(
    name: Name_,
  ): FunctionSpec<
    RuntimeAndFunctionType__,
    FunctionVisibility_,
    Name_,
    FunctionProvenance_.Convex<ExtractArgs<F>, ExtractReturns<F>>
  > => {
    validateConfectFunctionIdentifier(name);

    return makeProto({
      runtimeAndFunctionType,
      functionVisibility,
      name,
      functionProvenance: FunctionProvenance_.Convex<
        ExtractArgs<F>,
        ExtractReturns<F>
      >(),
      middlewareAttachments: [],
    });
  };

/**
 * Creates a spec factory for a public Convex query. Call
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
  RuntimeAndFunctionType_.ConvexQuery,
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
  RuntimeAndFunctionType_.ConvexQuery,
  "internal",
);
/**
 * Creates a spec factory for a public Convex mutation. Call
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
  RuntimeAndFunctionType_.ConvexMutation,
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
  RuntimeAndFunctionType_.ConvexMutation,
  "internal",
);
/**
 * Creates a spec factory for a public Convex action. Call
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
  RuntimeAndFunctionType_.ConvexAction,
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
  RuntimeAndFunctionType_.ConvexAction,
  "internal",
);
/**
 * Creates a spec factory for a public Convex Node.js action. Call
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
  RuntimeAndFunctionType_.NodeAction,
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
  RuntimeAndFunctionType_.NodeAction,
  "internal",
);
