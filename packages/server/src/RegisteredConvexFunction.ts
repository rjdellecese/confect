/**
 * Adapts handlers for generated Convex registrations. Use `FunctionImpl.make`
 * from `confect/_generated/server` rather than importing this subpath.
 *
 * @module
 *
 * @internal
 */

import {
  compileArgsSchema,
  compileReturnsSchema,
} from "@confect/core/SchemaToValidator";
import {
  actionGeneric,
  internalActionGeneric,
  internalMutationGeneric,
  internalQueryGeneric,
  mutationGeneric,
  queryGeneric,
} from "convex/server";
import type {
  DefaultFunctionArgs,
  FunctionVisibility,
  GenericMutationCtx,
  GenericQueryCtx,
} from "convex/server";
import { pipe } from "effect/Function";
import * as Clock from "effect/Clock";
import * as Data from "effect/Data";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import * as Scheduler_ from "effect/Scheduler";
import * as Auth from "./Auth";
import * as ConvexConfigProvider from "./ConvexConfigProvider";
import * as DatabaseReader from "./DatabaseReader";
import * as DocumentIds from "./DocumentIds";
import * as DatabaseSchema from "./DatabaseSchema";
import * as DatabaseWriter from "./DatabaseWriter";
import type * as DataModel from "./DataModel";
import * as ExecutionMetadata from "./ExecutionMetadata";
import * as RequestMetadata from "./RequestMetadata";
import * as TransactionMetadata from "./TransactionMetadata";
import * as MutationCtx from "./MutationCtx";
import * as MutationAuth from "./MutationAuth";
import * as MutationRunner from "./MutationRunner";
import * as MutationTransactionContext from "./MutationTransactionContext";
import * as QueryCtx from "./QueryCtx";
import * as QueryRunner from "./QueryRunner";
import * as QueryTransactionContext from "./QueryTransactionContext";
import * as RegisteredFunction from "./RegisteredFunction";
import type * as FunctionRegistryItem from "./FunctionRegistryItem";
import type * as ResolvedMiddleware from "./ResolvedMiddleware";
import * as Scheduler from "./Scheduler";
import * as Storage from "./Storage";
import { StorageActionWriter } from "./StorageActionWriter";
import { StorageWriter } from "./StorageWriter";
import type * as Handler from "./Handler";

/**
 * @internal
 */
export type Definition = Data.TaggedEnum<{
  PublicQuery: ReturnType<typeof queryFunction>;
  InternalQuery: ReturnType<typeof queryFunction>;
  PublicMutation: ReturnType<typeof mutationFunction>;
  InternalMutation: ReturnType<typeof mutationFunction>;
  PublicAction: ReturnType<typeof convexActionFunction>;
  InternalAction: ReturnType<typeof convexActionFunction>;
  Registered: { readonly handler: RegisteredFunction.Any };
}>;
/**
 * @internal
 */
export const Definition = Data.taggedEnum<Definition>();

/**
 * @internal
 */
export const prepare = (
  tableNames: ReadonlyArray<string>,
  item: FunctionRegistryItem.ConfectFunctionRegistryItem,
  resolvedMiddlewares: ReadonlyArray<ResolvedMiddleware.ResolvedMiddleware> = [],
  registrationTarget: DatabaseSchema.Target = DatabaseSchema.appTarget,
) => {
  const target = DatabaseSchema.checkedTarget(registrationTarget);
  return Match.value(item.functionType).pipe(
    Match.literalsExhaustive({
      query: () => {
        const definition = queryFunction({
          tableNames,
          target,
          name: item.name,
          functionVisibility: item.functionVisibility,
          args: item.args,
          returns: item.returns,
          error: item.error,
          handler: item.handler,
          resolvedMiddlewares,
        });
        return Match.value(item.functionVisibility).pipe(
          Match.literalsExhaustive({
            public: () => Definition.PublicQuery(definition),
            internal: () => Definition.InternalQuery(definition),
          }),
        );
      },
      mutation: () => {
        const definition = mutationFunction({
          tableNames,
          target,
          name: item.name,
          functionVisibility: item.functionVisibility,
          args: item.args,
          returns: item.returns,
          error: item.error,
          handler: item.handler,
          resolvedMiddlewares,
        });
        return Match.value(item.functionVisibility).pipe(
          Match.literalsExhaustive({
            public: () => Definition.PublicMutation(definition),
            internal: () => Definition.InternalMutation(definition),
          }),
        );
      },
      action: () => {
        const definition = convexActionFunction({
          target,
          name: item.name,
          functionVisibility: item.functionVisibility,
          args: item.args,
          returns: item.returns,
          error: item.error,
          handler: item.handler,
          resolvedMiddlewares,
        });
        return Match.value(item.functionVisibility).pipe(
          Match.literalsExhaustive({
            public: () => Definition.PublicAction(definition),
            internal: () => Definition.InternalAction(definition),
          }),
        );
      },
    }),
  );
};

/**
 * @internal
 */
export const make = (
  tableNames: ReadonlyArray<string>,
  item: FunctionRegistryItem.ConfectFunctionRegistryItem,
  resolvedMiddlewares: ReadonlyArray<ResolvedMiddleware.ResolvedMiddleware> = [],
  target: DatabaseSchema.Target = DatabaseSchema.appTarget,
): RegisteredFunction.Any =>
  register(prepare(tableNames, item, resolvedMiddlewares, target));

/**
 * Generated deployment modules register each group's handlers. In `.impl.ts`
 * use `FunctionImpl.make` and `GroupImpl.finalize` from
 * `confect/_generated/server` rather than registering functions directly.
 *
 * @internal
 */
export const register = (self: Definition): RegisteredFunction.Any =>
  Definition.$match(self, {
    PublicQuery: (definition) =>
      queryGeneric(RegisteredFunction.toConvexDefinition(definition)),
    InternalQuery: (definition) =>
      internalQueryGeneric(RegisteredFunction.toConvexDefinition(definition)),
    PublicMutation: (definition) =>
      mutationGeneric(RegisteredFunction.toConvexDefinition(definition)),
    InternalMutation: (definition) =>
      internalMutationGeneric(
        RegisteredFunction.toConvexDefinition(definition),
      ),
    PublicAction: (definition) =>
      actionGeneric(RegisteredFunction.toConvexDefinition(definition)),
    InternalAction: (definition) =>
      internalActionGeneric(RegisteredFunction.toConvexDefinition(definition)),
    Registered: ({ handler }) => handler,
  });

/**
 * Convex evicts a query from its cache once the execution observes the current
 * time (every `Date.now()` read is tracked). Effect's logging, span, and
 * elapsed-time machinery reads timestamps through the ambient `Clock`'s unsafe
 * accessors, which would silently opt any logging or timing query out of the
 * cache—and there is no untracked time source in the isolate to serve them
 * from, since Effect's own live clock falls back to `Date.now()` for monotonic
 * time when neither `process.hrtime` nor `performance.now` exists. Queries
 * therefore run with a `Clock` whose unsafe accessors all return constants, so
 * logging and spans never touch the tracker and `Effect.timed` and duration
 * metrics report a zero elapsed time, while the effectful accessors
 * (`Clock.currentTimeMillis`/`currentTimeNanos`/`monotonicTimeNanos`) read the
 * real time, making them an explicit opt-in to cache eviction. Raw `Date.now()`
 * calls in handler code likewise opt out honestly.
 */
const queryClock: Clock.Clock = {
  currentTimeMillisUnsafe: () => 0,
  currentTimeNanosUnsafe: () => 0n,
  monotonicTimeNanosUnsafe: () => 0n,
  // oxlint-disable-next-line effecttsgo/global-date-in-effect -- This access intentionally notifies Convex's query-cache tracker.
  currentTimeMillis: Effect.sync(() => Date.now()),
  // oxlint-disable-next-line effecttsgo/global-date-in-effect -- This access intentionally notifies Convex's query-cache tracker.
  currentTimeNanos: Effect.sync(() => BigInt(Date.now()) * 1_000_000n),
  // oxlint-disable-next-line effecttsgo/global-date-in-effect -- This access intentionally notifies Convex's query-cache tracker.
  monotonicTimeNanos: Effect.sync(() => BigInt(Date.now()) * 1_000_000n),
  // `Effect.sleep` resolves the ambient clock, so it cannot be used here—it
  // would recurse straight back into this `sleep`.
  sleep: (duration) =>
    Effect.callback<void>((resume) => {
      // oxlint-disable-next-line effecttsgo/global-timers-in-effect -- Effect.sleep would resolve this Clock and recurse.
      const handle = setTimeout(
        () => resume(Effect.void),
        Duration.toMillis(duration),
      );
      return Effect.sync(() => clearTimeout(handle));
    }),
};

const queryFunction = <
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
  Args,
  ConvexArgs extends DefaultFunctionArgs,
  Returns,
  ConvexReturns,
  E,
>({
  tableNames,
  target,
  name,
  functionVisibility,
  args,
  returns,
  error,
  handler,
  resolvedMiddlewares,
}: {
  tableNames: ReadonlyArray<DatabaseSchema.TableNames<DatabaseSchema_>>;
  target: DatabaseSchema_["target"];
  name: string;
  functionVisibility: FunctionVisibility;
  args: Schema.Codec<Args, ConvexArgs>;
  returns: Schema.Codec<Returns, ConvexReturns>;
  error: Schema.Codec<unknown> | undefined;
  handler: (
    a: Args,
  ) => Effect.Effect<Returns, E, Handler.QueryServices<DatabaseSchema_>>;
  resolvedMiddlewares: ReadonlyArray<ResolvedMiddleware.ResolvedMiddleware>;
}) => ({
  args: () => compileArgsSchema(args, target.scope),
  returns: () => compileReturnsSchema(returns, target.scope),
  handler: (
    ctx: GenericQueryCtx<
      DataModel.ToConvexDataModel<DataModel.FromDatabaseSchema<DatabaseSchema_>>
    >,
    actualArgs: ConvexArgs,
  ): Promise<ConvexReturns> =>
    Effect.gen(function* () {
      const decodedArgs = yield* pipe(
        actualArgs,
        Schema.decodeUnknownEffect(args),
        Effect.catchTag("SchemaError", Effect.die),
      );
      // oxlint-disable-next-line effecttsgo/any-unknown-in-error-context -- Middleware errors are intentionally erased here and validated by runHandlerPromise against the combined error schema below.
      const decodedReturns = yield* RegisteredFunction.applyMiddleware(
        handler(decodedArgs),
        resolvedMiddlewares,
        {
          name,
          functionType: "query",
          functionVisibility,
          args: decodedArgs,
        },
      ).pipe(
        Effect.provide([
          DatabaseReader.layer<DatabaseSchema_>(ctx.db, target.scope),
          DocumentIds.layer<
            DatabaseSchema.TableNames<DatabaseSchema_>,
            DatabaseSchema.Scope<DatabaseSchema_>
          >(tableNames, ctx.db, target.scope),
          Auth.layerForTarget<DatabaseSchema_["target"]>(target, ctx.auth),
          Storage.layer<DatabaseSchema.Scope<DatabaseSchema_>>(
            ctx.storage,
            target.scope,
          ),
          ExecutionMetadata.layer(ctx.meta),
          TransactionMetadata.layer(ctx.meta),
          QueryTransactionContext.layer(ctx),
          QueryRunner.layer(ctx.runQuery),
          QueryCtx.layer<
            DataModel.ToConvexDataModel<
              DataModel.FromDatabaseSchema<DatabaseSchema_>
            >,
            DatabaseSchema.Scope<DatabaseSchema_>
          >(ctx, target.scope),
          ConvexConfigProvider.layer,
        ]),
      );
      return yield* pipe(
        decodedReturns,
        Schema.encodeEffect(returns),
        Effect.catchTag("SchemaError", Effect.die),
      );
    }).pipe(
      Effect.provideService(Clock.Clock, queryClock),
      RegisteredFunction.runHandlerPromise(
        RegisteredFunction.combineErrorSchemas(error, resolvedMiddlewares),
        { scheduler: new Scheduler_.MixedScheduler("sync") },
      ),
    ),
});

type MutationContext<S extends DatabaseSchema.AnyWithProps> =
  GenericMutationCtx<
    DataModel.ToConvexDataModel<DataModel.FromDatabaseSchema<S>>
  >;

/**
 * @internal
 */
export function mutationLayer(
  tableNames: ReadonlyArray<string>,
  ctx: MutationContext<DatabaseSchema.AnyApp>,
  target?: DatabaseSchema.AppTarget,
): Layer.Layer<Handler.MutationServices<DatabaseSchema.AnyApp>>;
/**
 * @internal
 */
export function mutationLayer<S extends DatabaseSchema.AnyWithProps>(
  tableNames: ReadonlyArray<DatabaseSchema.TableNames<S>>,
  ctx: MutationContext<S>,
  ...targetArgs: DatabaseSchema.TargetArgs<S["target"]>
): Layer.Layer<Handler.MutationServices<S>>;
/**
 * @internal
 */
export function mutationLayer<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
>(
  tableNames: ReadonlyArray<DatabaseSchema.TableNames<DatabaseSchema_>>,
  ctx: MutationContext<DatabaseSchema_>,
  layerTarget: DatabaseSchema_["target"] = DatabaseSchema.appTarget,
): Layer.Layer<Handler.MutationServices<DatabaseSchema_>> {
  const target = DatabaseSchema.checkedTarget(layerTarget);
  return Layer.mergeAll(
    DatabaseReader.layer<DatabaseSchema_>(ctx.db, target.scope),
    DocumentIds.layer<
      DatabaseSchema.TableNames<DatabaseSchema_>,
      DatabaseSchema.Scope<DatabaseSchema_>
    >(tableNames, ctx.db, target.scope),
    DatabaseWriter.layer<DatabaseSchema_>(ctx.db, target.scope),
    MutationAuth.layerForTarget<DatabaseSchema_["target"]>(target, ctx.auth),
    Auth.layerForTarget<DatabaseSchema_["target"]>(target, ctx.auth),
    Scheduler.layer<DatabaseSchema.Scope<DatabaseSchema_>>(
      ctx.scheduler,
      target.scope,
    ),
    Storage.layer<DatabaseSchema.Scope<DatabaseSchema_>>(
      ctx.storage,
      target.scope,
    ),
    StorageWriter.layer<DatabaseSchema.Scope<DatabaseSchema_>>(
      ctx.storage,
      target.scope,
    ),
    StorageActionWriter.layer<DatabaseSchema.Scope<DatabaseSchema_>>(
      ctx.storage,
      target.scope,
    ),
    ExecutionMetadata.layer(ctx.meta),
    RequestMetadata.layer(RequestMetadata.forScope(ctx.meta, target.scope)),
    TransactionMetadata.layer(ctx.meta),
    QueryTransactionContext.layer(ctx),
    MutationTransactionContext.layer(ctx),
    QueryRunner.layer(ctx.runQuery),
    MutationRunner.layer(ctx.runMutation),
    MutationCtx.layer<
      DataModel.ToConvexDataModel<
        DataModel.FromDatabaseSchema<DatabaseSchema_>
      >,
      DatabaseSchema.Scope<DatabaseSchema_>
    >(ctx, target.scope),
    ConvexConfigProvider.layer,
  );
}

export type MutationServices<
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
> = Handler.MutationServices<DatabaseSchema_>;

const mutationFunction = <
  DatabaseSchema_ extends DatabaseSchema.AnyWithProps,
  Args,
  ConvexArgs extends DefaultFunctionArgs,
  Returns,
  ConvexReturns,
  E,
>({
  tableNames,
  target,
  name,
  functionVisibility,
  args,
  returns,
  error,
  handler,
  resolvedMiddlewares,
}: {
  tableNames: ReadonlyArray<DatabaseSchema.TableNames<DatabaseSchema_>>;
  target: DatabaseSchema_["target"];
  name: string;
  functionVisibility: FunctionVisibility;
  args: Schema.Codec<Args, ConvexArgs>;
  returns: Schema.Codec<Returns, ConvexReturns>;
  error: Schema.Codec<unknown> | undefined;
  handler: (
    a: Args,
  ) => Effect.Effect<Returns, E, Handler.MutationServices<DatabaseSchema_>>;
  resolvedMiddlewares: ReadonlyArray<ResolvedMiddleware.ResolvedMiddleware>;
}) => ({
  args: () => compileArgsSchema(args, target.scope),
  returns: () => compileReturnsSchema(returns, target.scope),
  handler: (
    ctx: MutationContext<DatabaseSchema_>,
    actualArgs: ConvexArgs,
  ): Promise<ConvexReturns> =>
    Effect.gen(function* () {
      const decodedArgs = yield* pipe(
        actualArgs,
        Schema.decodeUnknownEffect(args),
        Effect.catchTag("SchemaError", Effect.die),
      );
      // oxlint-disable-next-line effecttsgo/any-unknown-in-error-context -- Middleware errors are intentionally erased here and validated by runHandlerPromise against the combined error schema below.
      const decodedReturns = yield* RegisteredFunction.applyMiddleware(
        handler(decodedArgs),
        resolvedMiddlewares,
        {
          name,
          functionType: "mutation",
          functionVisibility,
          args: decodedArgs,
        },
      ).pipe(
        // oxlint-disable-next-line effecttsgo/strict-effect-provide -- This Convex entry point provides invocation-local services before runHandlerPromise executes the handler.
        Effect.provide(mutationLayer<DatabaseSchema_>(tableNames, ctx, target)),
      );
      return yield* pipe(
        decodedReturns,
        Schema.encodeEffect(returns),
        Effect.catchTag("SchemaError", Effect.die),
      );
    }).pipe(
      RegisteredFunction.runHandlerPromise(
        RegisteredFunction.combineErrorSchemas(error, resolvedMiddlewares),
        { scheduler: new Scheduler_.MixedScheduler("sync") },
      ),
    ),
});

const convexActionFunction = <
  Args,
  ConvexArgs extends DefaultFunctionArgs,
  Returns,
  ConvexReturns,
  E,
>({
  target,
  name,
  functionVisibility,
  args,
  returns,
  error,
  handler,
  resolvedMiddlewares,
}: {
  target: DatabaseSchema.Target;
  name: string;
  functionVisibility: FunctionVisibility;
  args: Schema.Codec<Args, ConvexArgs>;
  returns: Schema.Codec<Returns, ConvexReturns>;
  error: Schema.Codec<any, any> | undefined;
  handler: (
    a: Args,
  ) => Effect.Effect<
    Returns,
    E,
    Handler.ActionServices<DatabaseSchema.AnyWithProps>
  >;
  resolvedMiddlewares: ReadonlyArray<ResolvedMiddleware.ResolvedMiddleware>;
}) =>
  RegisteredFunction.actionFunctionBase({
    scope: target.scope,
    name,
    functionVisibility,
    args,
    returns,
    error,
    handler,
    resolvedMiddlewares,
    createLayer: (ctx) =>
      Layer.mergeAll(
        RegisteredFunction.actionLayer(ctx, target),
        ConvexConfigProvider.layer,
      ),
  });
