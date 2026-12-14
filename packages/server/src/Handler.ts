import type { FunctionSpec, RuntimeAndFunctionType } from "@confect/core";
import type * as FunctionProvenance from "@confect/core/FunctionProvenance";
import type * as NodeServices from "@effect/platform-node/NodeServices";
import type { Effect } from "effect";
import type * as ActionCtx from "./ActionCtx";
import type * as ActionRunner from "./ActionRunner";
import type * as Auth from "./Auth";
import type * as DatabaseReader from "./DatabaseReader";
import type * as DocumentIds from "./DocumentIds";
import type * as DatabaseSchema from "./DatabaseSchema";
import type * as DatabaseWriter from "./DatabaseWriter";
import type * as DataModel from "./DataModel";
import type { ExecutionMetadata } from "./ExecutionMetadata";
import type { RequestMetadata } from "./RequestMetadata";
import type { TransactionMetadata } from "./TransactionMetadata";
import type * as MutationCtx from "./MutationCtx";
import type * as MutationAuth from "./MutationAuth";
import type * as MutationRunner from "./MutationRunner";
import type { MutationTransactionContext } from "./MutationTransactionContext";
import type * as QueryCtx from "./QueryCtx";
import type * as QueryRunner from "./QueryRunner";
import type { QueryTransactionContext } from "./QueryTransactionContext";
import type * as RegisteredFunction from "./RegisteredFunction";
import type * as Scheduler from "./Scheduler";
import type * as Storage from "./Storage";
import type * as StorageActionWriter from "./StorageActionWriter";
import type * as StorageReader from "./StorageReader";
import type * as StorageWriter from "./StorageWriter";
import type * as VectorSearch from "./VectorSearch";

/**
 * @internal
 */
export type Handler<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
  FunctionSpec_ extends FunctionSpec.AnyWithProps,
  R = never,
> =
  FunctionSpec_ extends FunctionSpec.WithFunctionProvenance<
    FunctionSpec_,
    FunctionProvenance.AnyConvex
  >
    ? ConvexProvenanceHandler<FunctionSpec_>
    : FunctionSpec_ extends FunctionSpec.WithFunctionProvenance<
          FunctionSpec_,
          FunctionProvenance.AnyConfect
        >
      ? ConfectProvenanceHandler<DatabaseSchema_, FunctionSpec_, R>
      : never;

type ConvexProvenanceHandler<FunctionSpec_ extends FunctionSpec.AnyConvex> =
  RegisteredFunction.ConvexRegisteredFunction<FunctionSpec_>;

type ConfectProvenanceHandler<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
  FunctionSpec_ extends FunctionSpec.AnyConfect,
  R = never,
> =
  FunctionSpec_ extends FunctionSpec.WithFunctionType<FunctionSpec_, "query">
    ? ConfectProvenanceQuery<DatabaseSchema_, FunctionSpec_, R>
    : FunctionSpec_ extends FunctionSpec.WithFunctionType<
          FunctionSpec_,
          "mutation"
        >
      ? ConfectProvenanceMutation<DatabaseSchema_, FunctionSpec_, R>
      : FunctionSpec_ extends FunctionSpec.WithRuntimeAndFunctionType<
            FunctionSpec_,
            RuntimeAndFunctionType.ConvexAction
          >
        ? ConvexRuntimeAction<DatabaseSchema_, FunctionSpec_, R>
        : FunctionSpec_ extends FunctionSpec.WithRuntimeAndFunctionType<
              FunctionSpec_,
              RuntimeAndFunctionType.NodeAction
            >
          ? NodeRuntimeAction<DatabaseSchema_, FunctionSpec_, R>
          : never;

/**
 * Distinguishes a component schema from an app or an erased schema even when
 * TypeScript drops `undefined` from optional owner fields.
 *
 * @internal
 */
export type IsComponent<S extends DatabaseSchema.AnyWithProps> = [S] extends [
  never,
]
  ? false
  : DatabaseSchema.AnyWithProps extends S
    ? false
    : DatabaseSchema.Owner<S> extends string
      ? true
      : false;

type Local<S extends DatabaseSchema.AnyWithProps, Service> =
  IsComponent<S> extends true
    ? DatabaseSchema.ScopedService<Service, DatabaseSchema.Owner<S> & string>
    : Service;

/**
 * @internal
 */
export type SharedServices<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
> =
  | ExecutionMetadata
  | QueryRunner.QueryRunner
  | Local<DatabaseSchema_, Storage.Storage | StorageReader.StorageReader>
  | (IsComponent<DatabaseSchema_> extends true ? never : Auth.Auth);

/**
 * @internal
 */
export type WriteServices<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
> =
  | SharedServices<DatabaseSchema_>
  | RequestMetadata
  | MutationRunner.MutationRunner
  | Local<
      DatabaseSchema_,
      | StorageWriter.StorageWriter
      | StorageActionWriter.StorageActionWriter
      | Scheduler.Scheduler
    >;

/**
 * @internal
 */
export type TransactionServices<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
> =
  | SharedServices<DatabaseSchema_>
  | DatabaseReader.DatabaseReader<DatabaseSchema_>
  | DocumentIds.DocumentIds<DatabaseSchema_>
  | TransactionMetadata
  | QueryTransactionContext;

type NativeModel<S extends DatabaseSchema.AnyWithProps> =
  DataModel.ToConvexDataModel<DataModel.FromDatabaseSchema<S>>;

/**
 * @internal
 */
export type QueryServices<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
> =
  | TransactionServices<DatabaseSchema_>
  | (IsComponent<DatabaseSchema_> extends true
      ? QueryCtx.ComponentQueryCtx<DatabaseSchema_>
      : QueryCtx.QueryCtx<NativeModel<DatabaseSchema_>>);

/**
 * @internal
 */
export type MutationServices<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
> =
  | TransactionServices<DatabaseSchema_>
  | WriteServices<DatabaseSchema_>
  | DatabaseWriter.DatabaseWriter<DatabaseSchema_>
  | MutationTransactionContext
  | (IsComponent<DatabaseSchema_> extends true
      ? MutationCtx.ComponentMutationCtx<DatabaseSchema_>
      : | MutationAuth.MutationAuth
        | MutationCtx.MutationCtx<NativeModel<DatabaseSchema_>>);

/**
 * Shared by both action runtimes.
 *
 * @internal
 */
export type ActionServices<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
> =
  | WriteServices<DatabaseSchema_>
  | ActionRunner.ActionRunner
  | VectorSearch.VectorSearch<DataModel.FromDatabaseSchema<DatabaseSchema_>>
  | (IsComponent<DatabaseSchema_> extends true
      ? ActionCtx.ComponentActionCtx<DatabaseSchema_>
      : ActionCtx.ActionCtx<NativeModel<DatabaseSchema_>>);

/**
 * Every service Confect provides to a handler of some function type. A service
 * in this union that a function's own type lacks cannot be supplied any other
 * way.
 *
 * @category Models
 */
export type AnyServices<DatabaseSchema_ extends DatabaseSchema.AnyWithProps> =
  | QueryServices<DatabaseSchema_>
  | MutationServices<DatabaseSchema_>
  | ActionServices<DatabaseSchema_>;

/**
 * The Confect services a handler or middleware implementation cannot use: every
 * service in {@link AnyServices} that is not among its `AvailableServices`,
 * because Confect provides it only to other function types.
 *
 * @category Models
 */
export type UnavailableServices<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
  AvailableServices,
> =
  | Exclude<AnyServices<DatabaseSchema_>, AvailableServices>
  | (IsComponent<DatabaseSchema_> extends true
      ? | Auth.Auth
        | MutationAuth.MutationAuth
        | Storage.Storage
        | StorageReader.StorageReader
        | StorageWriter.StorageWriter
        | StorageActionWriter.StorageActionWriter
        | Scheduler.Scheduler
        | QueryCtx.QueryCtx<NativeModel<DatabaseSchema_>>
        | MutationCtx.MutationCtx<NativeModel<DatabaseSchema_>>
        | ActionCtx.ActionCtx<NativeModel<DatabaseSchema_>>
      : never);

/**
 * The services Confect provides to the handler of `FunctionSpec_` in its
 * runtime, before any that middleware or dependency layers add.
 *
 * @category Models
 */
export type Services<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
  FunctionSpec_ extends FunctionSpec.AnyWithProps,
> =
  FunctionSpec_ extends FunctionSpec.WithFunctionType<FunctionSpec_, "query">
    ? QueryServices<DatabaseSchema_>
    : FunctionSpec_ extends FunctionSpec.WithFunctionType<
          FunctionSpec_,
          "mutation"
        >
      ? MutationServices<DatabaseSchema_>
      : FunctionSpec_ extends FunctionSpec.WithRuntimeAndFunctionType<
            FunctionSpec_,
            RuntimeAndFunctionType.NodeAction
          >
        ? ActionServices<DatabaseSchema_> | NodeServices.NodeServices
        : ActionServices<DatabaseSchema_>;

/**
 * @internal
 */
export type ConfectProvenanceQuery<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
  FunctionSpec_ extends
    FunctionSpec.AnyWithRuntimeAndFunctionType<RuntimeAndFunctionType.AnyQuery>,
  R = never,
> = Base<FunctionSpec_, QueryServices<DatabaseSchema_> | R>;

/**
 * @internal
 */
export type ConfectProvenanceMutation<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
  FunctionSpec_ extends
    FunctionSpec.AnyWithRuntimeAndFunctionType<RuntimeAndFunctionType.AnyMutation>,
  R = never,
> = Base<FunctionSpec_, MutationServices<DatabaseSchema_> | R>;

/**
 * @internal
 */
export type ConvexRuntimeAction<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
  FunctionSpec_ extends
    FunctionSpec.AnyWithRuntimeAndFunctionType<RuntimeAndFunctionType.AnyAction>,
  R = never,
> = Base<FunctionSpec_, ActionServices<DatabaseSchema_> | R>;

/**
 * @internal
 */
export type NodeRuntimeAction<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
  FunctionSpec_ extends
    FunctionSpec.AnyWithRuntimeAndFunctionType<RuntimeAndFunctionType.NodeAction>,
  R = never,
> = Base<
  FunctionSpec_,
  ActionServices<DatabaseSchema_> | NodeServices.NodeServices | R
>;

type Base<FunctionSpec_ extends FunctionSpec.AnyWithProps, R> = (
  args: FunctionSpec.Args<FunctionSpec_>,
) => Effect.Effect<
  FunctionSpec.Returns<FunctionSpec_>,
  FunctionSpec.Error<FunctionSpec_>,
  R
>;

/**
 * @internal
 */
export type Any = AnyConfectProvenance | AnyConvexProvenance;

/**
 * @internal
 */
export type AnyConfectProvenance = Base<FunctionSpec.AnyConfect, any>;

/**
 * @internal
 */
export type AnyConvexProvenance = RegisteredFunction.Any;

/**
 * @internal
 */
export type WithName<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
  FunctionSpec_ extends FunctionSpec.AnyWithProps,
  FunctionName extends string,
  R = never,
> = Handler<
  DatabaseSchema_,
  FunctionSpec.WithName<FunctionSpec_, FunctionName>,
  R
>;
