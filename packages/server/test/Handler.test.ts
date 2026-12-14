import { FunctionSpec } from "@confect/core";
import { describe, expectTypeOf, it } from "@effect/vitest";
import type {
  RegisteredAction,
  RegisteredMutation,
  RegisteredQuery,
} from "convex/server";
import type { CommitTsPlaceholder, Infer } from "convex/values";
import { v } from "convex/values";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { ExecutionMetadata } from "@confect/server/ExecutionMetadata";
import type * as Handler from "@confect/server/Handler";
import * as DatabaseSchema from "@confect/server/DatabaseSchema";
import * as QueryCtx from "@confect/server/QueryCtx";
import * as MutationCtx from "@confect/server/MutationCtx";
import * as ActionCtx from "@confect/server/ActionCtx";
import * as Auth from "@confect/server/Auth";
import * as FunctionImpl from "@confect/server/FunctionImpl";
import * as GroupSpec from "@confect/core/GroupSpec";
import type * as MutationAuth from "@confect/server/MutationAuth";
import type * as DocumentIds from "@confect/server/DocumentIds";
import type * as HttpRouter from "@confect/server/HttpRouter";
import type { RequestMetadata } from "@confect/server/RequestMetadata";
import type { TransactionMetadata } from "@confect/server/TransactionMetadata";
import type { QueryTransactionContext } from "@confect/server/QueryTransactionContext";
import type { MutationTransactionContext } from "@confect/server/MutationTransactionContext";
import * as Storage from "@confect/server/Storage";
import * as Scheduler from "@confect/server/Scheduler";
import type { StorageReader } from "@confect/server/StorageReader";
import type { StorageWriter } from "@confect/server/StorageWriter";
import type { StorageActionWriter } from "@confect/server/StorageActionWriter";
import type { BlobNotFoundError } from "@confect/server/BlobNotFoundError";
import { GenericId } from "@confect/core/GenericId";
import type schema from "./mock-backend/fixtures/confect/_generated/schema";
import {
  internalAction,
  mutation,
  query,
} from "./mock-backend/fixtures/convex/_generated/server";

type ExtractQueryReturns<F> =
  F extends RegisteredQuery<any, any, infer R> ? R : never;

type ExtractMutationReturns<F> =
  F extends RegisteredMutation<any, any, infer R> ? R : never;

type ExtractActionReturns<F> =
  F extends RegisteredAction<any, any, infer R> ? R : never;

describe("Handler", () => {
  it("keeps app identity, signing and app contexts out of component handlers", () => {
    const component = DatabaseSchema.make({}, "definition:counter");
    const Query = QueryCtx.ComponentQueryCtx<typeof component>();
    const Mutation = MutationCtx.ComponentMutationCtx<typeof component>();
    const Action = ActionCtx.ComponentActionCtx<typeof component>();
    type Services = Handler.AnyServices<typeof component>;
    const storage = Storage.scoped<"definition:counter">();
    const scheduler = Scheduler.scoped<"definition:counter">();
    const other = Storage.scoped<"definition:other">();
    expectTypeOf<typeof storage.Identifier>().toExtend<Services>();
    expectTypeOf<typeof scheduler.Identifier>().toExtend<Services>();
    expectTypeOf<typeof other.Identifier>().not.toExtend<Services>();
    expectTypeOf<Storage.Storage>().not.toExtend<Services>();
    expectTypeOf<Scheduler.Scheduler>().not.toExtend<Services>();
    expectTypeOf<Auth.Auth>().not.toExtend<Services>();
    expectTypeOf<MutationAuth.MutationAuth>().not.toExtend<Services>();
    expectTypeOf<typeof Query.Service>().not.toHaveProperty("auth");
    expectTypeOf<typeof Mutation.Service>().not.toHaveProperty("auth");
    expectTypeOf<typeof Action.Service>().not.toHaveProperty("auth");
    expectTypeOf<typeof Query.Identifier>().toExtend<
      Handler.QueryServices<typeof component>
    >();
    expectTypeOf<typeof Mutation.Identifier>().toExtend<
      Handler.MutationServices<typeof component>
    >();
    expectTypeOf<typeof Action.Identifier>().toExtend<
      Handler.ActionServices<typeof component>
    >();
    expectTypeOf<typeof Mutation.Identifier>().not.toExtend<
      Handler.QueryServices<typeof component>
    >();
    const group = GroupSpec.make().addFunction(
      FunctionSpec.publicMutation({
        name: "write",
        returns: () => Schema.Null,
      }),
    );
    const builder = FunctionImpl.builder<typeof component>();
    builder.make(group, "write", () => Effect.as(Mutation, null));
    // @ts-expect-error An app's Auth service is not a component dependency.
    builder.make(group, "write", () => Effect.as(Auth.Auth, null));
    const appContext = MutationCtx.MutationCtx<Record<never, never>>();
    builder.make(group, "write", () =>
      // @ts-expect-error The app context would reintroduce identity and JWT signing.
      Effect.as(appContext, null),
    );
  });

  it("provides JWT signing only in mutation handlers", () => {
    type Signing = MutationAuth.MutationAuth;
    expectTypeOf<Signing>().toExtend<Handler.MutationServices<typeof schema>>();
    expectTypeOf<Signing>().not.toExtend<
      Handler.QueryServices<typeof schema>
    >();
    expectTypeOf<Signing>().not.toExtend<
      Handler.ActionServices<typeof schema>
    >();
    expectTypeOf<Signing>().not.toExtend<HttpRouter.Services<typeof schema>>();
    const nodeAction = FunctionSpec.publicNodeAction({
      name: "sign",
      returns: () => Schema.String,
    });
    type NodeServices = Effect.Services<
      ReturnType<Handler.Handler<typeof schema, typeof nodeAction>>
    >;
    expectTypeOf<Signing>().not.toExtend<NodeServices>();
  });

  it("provides DocumentIds only in query and mutation contexts", () => {
    type Ids = DocumentIds.DocumentIds<typeof schema>;
    expectTypeOf<Ids>().toExtend<Handler.QueryServices<typeof schema>>();
    expectTypeOf<Ids>().toExtend<Handler.MutationServices<typeof schema>>();
    expectTypeOf<Ids>().not.toExtend<Handler.ActionServices<typeof schema>>();
    expectTypeOf<Ids>().not.toExtend<HttpRouter.Services<typeof schema>>();
    const nodeAction = FunctionSpec.publicNodeAction({
      name: "ids",
      returns: () => Schema.Null,
    });
    type NodeServices = Effect.Services<
      ReturnType<Handler.Handler<typeof schema, typeof nodeAction>>
    >;
    expectTypeOf<Ids>().not.toExtend<NodeServices>();
  });

  describe("transaction-control service availability", () => {
    type Controls = QueryTransactionContext | MutationTransactionContext;

    it("permits query controls but rejects mutation controls in queries", () => {
      expectTypeOf<
        Extract<Handler.QueryServices<typeof schema>, Controls>
      >().toEqualTypeOf<QueryTransactionContext>();
      expectTypeOf<MutationTransactionContext>().not.toExtend<
        Handler.QueryServices<typeof schema>
      >();
      expectTypeOf<
        Effect.Effect<string, never, MutationTransactionContext>
      >().not.toExtend<
        Effect.Effect<string, never, Handler.QueryServices<typeof schema>>
      >();
    });

    it("permits reading the commit timestamp placeholder in mutations only", () => {
      type CommitTimestamp = TransactionMetadata["Service"]["commitTimestamp"];
      expectTypeOf<CommitTimestamp>().toExtend<
        Effect.Effect<
          CommitTsPlaceholder,
          never,
          Handler.MutationServices<typeof schema>
        >
      >();
      expectTypeOf<CommitTimestamp>().not.toExtend<
        Effect.Effect<
          CommitTsPlaceholder,
          never,
          Handler.QueryServices<typeof schema>
        >
      >();
      expectTypeOf<
        TransactionMetadata["Service"]["snapshotTimestamp"]
      >().toExtend<
        Effect.Effect<bigint, never, Handler.QueryServices<typeof schema>>
      >();
    });

    it("permits both control services in mutations", () => {
      expectTypeOf<
        Extract<Handler.MutationServices<typeof schema>, Controls>
      >().toEqualTypeOf<Controls>();
    });

    it("rejects transaction controls in both action runtimes and HTTP handlers", () => {
      const action = FunctionSpec.publicAction({
        name: "action",
        returns: () => Schema.Null,
      });
      const nodeAction = FunctionSpec.publicNodeAction({
        name: "nodeAction",
        returns: () => Schema.Null,
      });
      type ActionEnvironment = Effect.Services<
        ReturnType<Handler.Handler<typeof schema, typeof action>>
      >;
      type NodeActionEnvironment = Effect.Services<
        ReturnType<Handler.Handler<typeof schema, typeof nodeAction>>
      >;
      expectTypeOf<Extract<ActionEnvironment, Controls>>().toBeNever();
      expectTypeOf<Extract<NodeActionEnvironment, Controls>>().toBeNever();
      expectTypeOf<
        Extract<HttpRouter.Services<typeof schema>, Controls>
      >().toBeNever();
      expectTypeOf<
        Effect.Effect<null, never, QueryTransactionContext>
      >().not.toExtend<Effect.Effect<null, never, ActionEnvironment>>();
      expectTypeOf<
        Effect.Effect<null, never, MutationTransactionContext>
      >().not.toExtend<Effect.Effect<null, never, NodeActionEnvironment>>();
      expectTypeOf<Effect.Effect<null, never, Controls>>().not.toExtend<
        Effect.Effect<null, never, HttpRouter.Services<typeof schema>>
      >();
    });
  });

  describe("storage capability availability", () => {
    type StorageServices =
      | Storage.Storage
      | StorageReader
      | StorageWriter
      | StorageActionWriter;

    it("preserves legacy services and restricts write capabilities by context", () => {
      expectTypeOf<
        Extract<Handler.QueryServices<typeof schema>, StorageServices>
      >().toEqualTypeOf<Storage.Storage | StorageReader>();
      expectTypeOf<
        Extract<Handler.MutationServices<typeof schema>, StorageServices>
      >().toEqualTypeOf<StorageServices>();
      expectTypeOf<
        Extract<Handler.ActionServices<typeof schema>, StorageServices>
      >().toEqualTypeOf<StorageServices>();
      expectTypeOf<
        Extract<HttpRouter.Services<typeof schema>, StorageServices>
      >().toEqualTypeOf<StorageServices>();

      const nodeAction = FunctionSpec.publicNodeAction({
        name: "storage",
        returns: () => Schema.Null,
      });
      type NodeServices = Effect.Services<
        ReturnType<Handler.Handler<typeof schema, typeof nodeAction>>
      >;
      expectTypeOf<
        Extract<NodeServices, StorageServices>
      >().toEqualTypeOf<StorageServices>();
    });

    it("infers only the capabilities and errors required by each operation", () => {
      const id = GenericId("_storage").make("storage-id");
      const read = Effect.gen(function* () {
        const storage = yield* Storage.Storage;
        return yield* storage.getUrl(id);
      });
      const upload = Effect.gen(function* () {
        const storage = yield* Storage.Storage;
        return yield* storage.generateUploadUrl;
      });
      const remove = Effect.gen(function* () {
        const storage = yield* Storage.Storage;
        yield* storage.delete(id);
      });
      const get = Effect.gen(function* () {
        const storage = yield* Storage.Storage;
        return yield* storage.get(id);
      });
      const store = Effect.gen(function* () {
        const storage = yield* Storage.Storage;
        return yield* storage.store(new Blob());
      });

      expectTypeOf(read).toEqualTypeOf<
        Effect.Effect<URL, BlobNotFoundError, Storage.Storage>
      >();
      expectTypeOf(upload).toEqualTypeOf<
        Effect.Effect<URL, never, Storage.Storage | StorageWriter>
      >();
      expectTypeOf(remove).toEqualTypeOf<
        Effect.Effect<void, BlobNotFoundError, Storage.Storage | StorageWriter>
      >();
      expectTypeOf(get).toEqualTypeOf<
        Effect.Effect<
          Blob,
          BlobNotFoundError,
          Storage.Storage | StorageActionWriter
        >
      >();
      expectTypeOf(store).toEqualTypeOf<
        Effect.Effect<
          GenericId<"_storage">,
          never,
          Storage.Storage | StorageActionWriter
        >
      >();

      expectTypeOf<Effect.Services<typeof read>>().toExtend<
        Handler.QueryServices<typeof schema>
      >();
      expectTypeOf<Effect.Services<typeof upload>>().not.toExtend<
        Handler.QueryServices<typeof schema>
      >();
      expectTypeOf<Effect.Services<typeof remove>>().not.toExtend<
        Handler.QueryServices<typeof schema>
      >();
      expectTypeOf<Effect.Services<typeof get>>().not.toExtend<
        Handler.QueryServices<typeof schema>
      >();
      expectTypeOf<Effect.Services<typeof store>>().not.toExtend<
        Handler.QueryServices<typeof schema>
      >();
      expectTypeOf<Effect.Services<typeof upload | typeof remove>>().toExtend<
        Handler.MutationServices<typeof schema>
      >();
      expectTypeOf<Effect.Services<typeof get>>().toExtend<
        Handler.MutationServices<typeof schema>
      >();
      expectTypeOf<Effect.Services<typeof store>>().toExtend<
        Handler.MutationServices<typeof schema>
      >();
      expectTypeOf<
        Effect.Services<
          | typeof read
          | typeof upload
          | typeof remove
          | typeof get
          | typeof store
        >
      >().toExtend<Handler.ActionServices<typeof schema>>();
    });
  });

  describe("metadata service availability", () => {
    type MetadataServices =
      | ExecutionMetadata
      | RequestMetadata
      | TransactionMetadata;

    it("allows execution metadata and transaction metrics in queries", () => {
      expectTypeOf<
        Extract<Handler.QueryServices<typeof schema>, MetadataServices>
      >().toEqualTypeOf<ExecutionMetadata | TransactionMetadata>();
      expectTypeOf<RequestMetadata>().not.toExtend<
        Handler.QueryServices<typeof schema>
      >();
    });

    it("allows every metadata service in mutations", () => {
      expectTypeOf<
        Extract<Handler.MutationServices<typeof schema>, MetadataServices>
      >().toEqualTypeOf<MetadataServices>();
    });

    it("allows execution and request metadata but not transactions in both action runtimes", () => {
      const action = FunctionSpec.publicAction({
        name: "action",
        returns: () => Schema.Null,
      });
      const nodeAction = FunctionSpec.publicNodeAction({
        name: "nodeAction",
        returns: () => Schema.Null,
      });
      type ActionEnvironment = Effect.Services<
        ReturnType<Handler.Handler<typeof schema, typeof action>>
      >;
      type NodeActionEnvironment = Effect.Services<
        ReturnType<Handler.Handler<typeof schema, typeof nodeAction>>
      >;

      expectTypeOf<
        Extract<ActionEnvironment, MetadataServices>
      >().toEqualTypeOf<ExecutionMetadata | RequestMetadata>();
      expectTypeOf<
        Extract<NodeActionEnvironment, MetadataServices>
      >().toEqualTypeOf<ExecutionMetadata | RequestMetadata>();
      expectTypeOf<TransactionMetadata>().not.toExtend<ActionEnvironment>();
      expectTypeOf<TransactionMetadata>().not.toExtend<NodeActionEnvironment>();
    });

    it("allows execution and request metadata but not transactions in HTTP handlers", () => {
      expectTypeOf<
        Extract<HttpRouter.Services<typeof schema>, MetadataServices>
      >().toEqualTypeOf<ExecutionMetadata | RequestMetadata>();
      expectTypeOf<TransactionMetadata>().not.toExtend<
        HttpRouter.Services<typeof schema>
      >();
    });
  });

  describe("ConvexProvenanceHandler preserves the raw Convex registered function type", () => {
    it("query", () => {
      const vQueryArgs = { tag: v.string() };
      const _vQueryArgsObject = v.object(vQueryArgs);

      const vQueryReturns = v.array(v.string());

      type QueryArgs = Infer<typeof _vQueryArgsObject>;
      type QueryReturns = Infer<typeof vQueryReturns>;

      const _myQuery = query({
        args: vQueryArgs,
        returns: vQueryReturns,
        handler: () => Promise.resolve(["hello"]),
      });

      const _spec =
        FunctionSpec.convexPublicQuery<typeof _myQuery>()("myQuery");

      type Result = Handler.Handler<typeof schema, typeof _spec>;

      expectTypeOf<Result>().toEqualTypeOf<
        RegisteredQuery<"public", QueryArgs, QueryReturns>
      >();

      type ResultReturns = ExtractQueryReturns<Result>;
      expectTypeOf<ResultReturns>().toEqualTypeOf<Promise<QueryReturns>>();
    });

    it("mutation", () => {
      const vMutationArgs = { id: v.string() };
      const _vMutationArgsObject = v.object(vMutationArgs);

      const vMutationReturns = v.null();

      type MutationArgs = Infer<typeof _vMutationArgsObject>;
      type MutationReturns = Infer<typeof vMutationReturns>;

      const _myMutation = mutation({
        args: vMutationArgs,
        returns: vMutationReturns,
        handler: () => Promise.resolve(null),
      });

      const _spec =
        FunctionSpec.convexPublicMutation<typeof _myMutation>()("myMutation");

      type Result = Handler.Handler<typeof schema, typeof _spec>;

      expectTypeOf<Result>().toEqualTypeOf<
        RegisteredMutation<"public", MutationArgs, MutationReturns>
      >();

      type ResultReturns = ExtractMutationReturns<Result>;
      expectTypeOf<ResultReturns>().toEqualTypeOf<Promise<MutationReturns>>();
    });

    it("action", () => {
      const vActionArgs = { url: v.string() };
      const _vActionArgsObject = v.object(vActionArgs);

      const vActionReturns = { status: v.number() };
      const _vActionReturnsObject = v.object(vActionReturns);

      type ActionArgs = Infer<typeof _vActionArgsObject>;
      type ActionReturns = Infer<typeof _vActionReturnsObject>;

      const _myAction = internalAction({
        args: vActionArgs,
        returns: vActionReturns,
        handler: () => Promise.resolve({ status: 200 }),
      });

      const _spec =
        FunctionSpec.convexInternalAction<typeof _myAction>()("myAction");

      type Result = Handler.Handler<typeof schema, typeof _spec>;

      expectTypeOf<Result>().toEqualTypeOf<
        RegisteredAction<"internal", ActionArgs, ActionReturns>
      >();

      type ResultReturns = ExtractActionReturns<Result>;
      expectTypeOf<ResultReturns>().toEqualTypeOf<Promise<ActionReturns>>();
    });
  });
});
