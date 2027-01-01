import { Assert, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import { throws as assertThrows } from "node:assert/strict";
import {
  FunctionImpl,
  GroupImpl,
  MiddlewareImpl,
  RegisteredFunctions,
} from "@confect/server";
import type * as DatabaseReaderModule from "@confect/server/DatabaseReader";
import type * as DatabaseWriterModule from "@confect/server/DatabaseWriter";
import type * as Handler from "@confect/server/Handler";
import * as MutationAuth from "@confect/server/MutationAuth";
import * as DocumentIds from "@confect/server/DocumentIds";
import type { ExecutionMetadata } from "@confect/server/ExecutionMetadata";
import type { RequestMetadata } from "@confect/server/RequestMetadata";
import type { TransactionMetadata } from "@confect/server/TransactionMetadata";
import * as QueryTransactionContext from "@confect/server/QueryTransactionContext";
import * as MutationTransactionContext from "@confect/server/MutationTransactionContext";
import * as Storage from "@confect/server/Storage";
import type { StorageWriter } from "@confect/server/StorageWriter";
import type { StorageActionWriter } from "@confect/server/StorageActionWriter";
import { GenericId } from "@confect/core/GenericId";
import { FunctionSpec, GroupSpec, MiddlewareSpec } from "@confect/core";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import tableNames from "./mock-backend/fixtures/confect/_generated/tableNames";
import type databaseSchema from "./mock-backend/fixtures/confect/_generated/schema";
import type { NoViewer } from "./mock-backend/fixtures/confect/middleware/ProvideViewer.spec";
import ProvideViewer, {
  Viewer,
} from "./mock-backend/fixtures/confect/middleware/ProvideViewer.spec";

const boundMiddleware = MiddlewareImpl.builder<typeof databaseSchema>();

const viewerName = FunctionSpec.publicQuery({
  name: "viewerName",
  returns: () => Schema.String,
});

const coveredGroup = GroupSpec.make()
  .middleware(ProvideViewer)
  .addFunction(viewerName);

const bareGroup = GroupSpec.make().addFunction(viewerName);

type HandlerFor<Group extends GroupSpec.AnyWithProps> = Handler.WithName<
  typeof databaseSchema,
  GroupSpec.Functions<Group>,
  "viewerName",
  MiddlewareSpec.Provides<GroupSpec.MiddlewareSpecs<Group>>
>;

export default Test.root("MiddlewareImpl")(function* () {
  yield* Test.suite("implementation options")(function* () {
    class GroupPolicy extends MiddlewareSpec.MiddlewareSpec<GroupPolicy>()(
      "GroupPolicy",
      {
        options: () => Schema.Struct({ label: Schema.String }),
        functionTypes: { query: true, mutation: true, action: true },
      },
    ) {}

    class FunctionPolicy extends MiddlewareSpec.MiddlewareSpec<FunctionPolicy>()(
      "FunctionPolicy",
      {
        options: () => Schema.Struct({ tolerateMissing: Schema.Boolean }),
        functionTypes: { query: true, mutation: true, action: true },
      },
    ) {}

    class Observe extends MiddlewareSpec.MiddlewareSpec<Observe>()("Observe", {
      functionTypes: { query: true, mutation: true, action: true },
    }) {}

    yield* Test.fn("types options for the common implementation strategy")(
      () => {
        boundMiddleware.make(
          GroupPolicy,
          (handler, { options, invocation }) => {
            expectTypeOf(options).toEqualTypeOf<{
              readonly label: string;
            }>();
            expectTypeOf(invocation).toEqualTypeOf<{
              readonly name: string;
              readonly functionType: "query" | "mutation" | "action";
              readonly functionVisibility: "public" | "internal";
              readonly args: unknown;
            }>();
            return handler;
          },
        );
      },
    );

    yield* Test.fn("types options for each function-type implementation")(
      () => {
        boundMiddleware.makeByFunctionType(FunctionPolicy, {
          query: (handler, { options }) => {
            expectTypeOf(options).toEqualTypeOf<{
              readonly tolerateMissing: boolean;
            }>();
            return handler;
          },
          mutation: (handler, { options }) => {
            expectTypeOf(options).toEqualTypeOf<{
              readonly tolerateMissing: boolean;
            }>();
            return handler;
          },
          action: (handler, { options }) => {
            expectTypeOf(options).toEqualTypeOf<{
              readonly tolerateMissing: boolean;
            }>();
            return handler;
          },
        });
      },
    );

    yield* Test.fn(
      "omits options from the context type for optionless middleware",
    )(() => {
      boundMiddleware.make(Observe, (handler, context) => {
        expectTypeOf<keyof typeof context>().toEqualTypeOf<"invocation">();
        expectTypeOf(context.invocation).toEqualTypeOf<
          MiddlewareSpec.MiddlewareOptions["invocation"]
        >();
        return handler;
      });
    });

    yield* Test.fn(
      "retains the options field when a declared schema accepts undefined",
    )(() => {
      class UndefinedPolicy extends MiddlewareSpec.MiddlewareSpec<UndefinedPolicy>()(
        "UndefinedPolicy",
        {
          options: () => Schema.Undefined,
          functionTypes: { query: true, mutation: true, action: true },
        },
      ) {}

      boundMiddleware.make(UndefinedPolicy, (handler, context) => {
        expectTypeOf<keyof typeof context>().toEqualTypeOf<
          "options" | "invocation"
        >();
        expectTypeOf(context.options).toBeUndefined();
        return handler;
      });
      boundMiddleware.makeByFunctionType(UndefinedPolicy, {
        query: (handler, { options }) => {
          expectTypeOf(options).toBeUndefined();
          return handler;
        },
        mutation: (handler, { options }) => {
          expectTypeOf(options).toBeUndefined();
          return handler;
        },
        action: (handler, { options }) => {
          expectTypeOf(options).toBeUndefined();
          return handler;
        },
      });
    });

    yield* Test.fn(
      "allows invocation-only callbacks with either implementation strategy",
    )(() => {
      boundMiddleware.make(Observe, (handler, { invocation }) => {
        expectTypeOf(invocation).toEqualTypeOf<
          MiddlewareSpec.MiddlewareOptions["invocation"]
        >();
        return handler;
      });
      boundMiddleware.makeByFunctionType(Observe, {
        query: (handler, context) => {
          expectTypeOf<keyof typeof context>().toEqualTypeOf<"invocation">();
          expectTypeOf(context.invocation).toEqualTypeOf<
            MiddlewareSpec.MiddlewareOptions["invocation"]
          >();
          return handler;
        },
        mutation: (handler, context) => {
          expectTypeOf<keyof typeof context>().toEqualTypeOf<"invocation">();
          expectTypeOf(context.invocation).toEqualTypeOf<
            MiddlewareSpec.MiddlewareOptions["invocation"]
          >();
          return handler;
        },
        action: (handler, context) => {
          expectTypeOf<keyof typeof context>().toEqualTypeOf<"invocation">();
          expectTypeOf(context.invocation).toEqualTypeOf<
            MiddlewareSpec.MiddlewareOptions["invocation"]
          >();
          return handler;
        },
      });
    });
  });

  yield* Test.suite("handler environment widening")(function* () {
    yield* Test.fn(
      "accepts handlers consuming a service provided by an attached middleware",
    )(() => {
      const implementation = FunctionImpl.make(coveredGroup, "viewerName", () =>
        Effect.gen(function* () {
          const viewer = yield* Viewer;

          return viewer.username;
        }),
      );
      Assert.strictEquals(Layer.isLayer(implementation), true);
    });

    yield* Test.fn(
      "widens the handler environment with middleware provides exactly when attached",
    )(() => {
      expectTypeOf<
        Extract<
          Effect.Services<ReturnType<HandlerFor<typeof coveredGroup>>>,
          Viewer
        >
      >().toEqualTypeOf<Viewer>();
      expectTypeOf<
        Extract<
          Effect.Services<ReturnType<HandlerFor<typeof bareGroup>>>,
          Viewer
        >
      >().toBeNever();
    });

    yield* Test.fn(
      "widens the handler environment with function-level middleware provides",
    )(() => {
      const functionCoveredGroup = GroupSpec.make().addFunction(
        viewerName.middleware(ProvideViewer),
      );

      type FunctionLevelExtra = MiddlewareSpec.Provides<
        FunctionSpec.MiddlewareSpecs<
          GroupSpec.Functions<typeof functionCoveredGroup>
        >
      >;

      expectTypeOf<FunctionLevelExtra>().toEqualTypeOf<Viewer>();

      FunctionImpl.make(functionCoveredGroup, "viewerName", () =>
        Effect.gen(function* () {
          const viewer = yield* Viewer;

          return viewer.username;
        }),
      );
    });
  });

  yield* Test.suite("cross-middleware requires")(function* () {
    class NeedsViewer extends MiddlewareSpec.MiddlewareSpec<
      NeedsViewer,
      { requires: Viewer }
    >()("NeedsViewer", {
      functionTypes: { query: true, mutation: true, action: true },
    }) {}

    yield* Test.fn("lets an implementation consume its declared requires")(
      () => {
        const implementation = boundMiddleware.make(NeedsViewer, (handler) =>
          Effect.gen(function* () {
            const viewer = yield* Viewer;

            return viewer.username.length > 0 ? yield* handler : yield* handler;
          }),
        );
        Assert.strictEquals(Layer.isLayer(implementation), true);
      },
    );

    yield* Test.fn(
      "rejects a group whose function middleware has unsatisfied requires",
    )(() => {
      const unsatisfied = GroupSpec.make().addFunction(
        viewerName.middleware(NeedsViewer),
      );

      expectTypeOf(unsatisfied).not.toExtend<
        Parameters<typeof GroupImpl.make<typeof unsatisfied>>[0]
      >();
    });

    yield* Test.fn(
      "accepts a group whose provider middleware covers the requirement",
    )(() => {
      const satisfied = GroupSpec.make()
        .middleware(ProvideViewer)
        .addFunction(viewerName.middleware(NeedsViewer));

      const implementation = GroupImpl.make(satisfied);
      Assert.strictEquals(Layer.isLayer(implementation), true);
    });
  });

  yield* Test.suite("function-level implementation requirements")(function* () {
    yield* Test.fn(
      "requires implementations for function-level middleware too",
    )(() => {
      const functionCoveredGroup = GroupSpec.make().addFunction(
        viewerName.middleware(ProvideViewer),
      );

      expectTypeOf<
        MiddlewareImpl.FromGroupSpec<typeof functionCoveredGroup>
      >().toEqualTypeOf<MiddlewareImpl.MiddlewareImpl<"ProvideViewer">>();
    });
  });

  yield* Test.suite("implementation service bounds")(function* () {
    yield* Test.fn("shares DocumentIds only between queries and mutations")(
      () => {
        type Ids = DocumentIds.DocumentIds<typeof databaseSchema>;
        expectTypeOf<Ids>().toExtend<QueryMutation>();
        expectTypeOf<Ids>().toExtend<MutationOnly>();
        expectTypeOf<Ids>().not.toExtend<AllFunctionTypes>();
        expectTypeOf<Ids>().not.toExtend<
          MiddlewareImpl.CommonServices<
            typeof databaseSchema,
            "query" | "action"
          >
        >();
        expectTypeOf<Ids>().not.toExtend<
          MiddlewareImpl.CommonServices<
            typeof databaseSchema,
            "mutation" | "action"
          >
        >();

        class CheckIds extends MiddlewareSpec.MiddlewareSpec<CheckIds>()(
          "CheckIds",
          {
            functionTypes: { query: true, mutation: true, action: false },
          },
        ) {}
        boundMiddleware.make(CheckIds, (handler) =>
          Effect.flatMap(
            DocumentIds.DocumentIds<typeof databaseSchema>(),
            (ids) => Effect.andThen(ids.identify("input"), handler),
          ),
        );
      },
    );

    type Controls =
      | QueryTransactionContext.QueryTransactionContext
      | MutationTransactionContext.MutationTransactionContext;

    yield* Test.fn("shares query controls only between queries and mutations")(
      () => {
        expectTypeOf<
          Extract<QueryMutation, Controls>
        >().toEqualTypeOf<QueryTransactionContext.QueryTransactionContext>();
        expectTypeOf<
          Extract<MutationOnly, Controls>
        >().toEqualTypeOf<Controls>();
        expectTypeOf<Extract<AllFunctionTypes, Controls>>().toBeNever();
        expectTypeOf<
          Extract<
            MiddlewareImpl.CommonServices<
              typeof databaseSchema,
              "query" | "action"
            >,
            Controls
          >
        >().toBeNever();
        expectTypeOf<
          Extract<
            MiddlewareImpl.CommonServices<
              typeof databaseSchema,
              "mutation" | "action"
            >,
            Controls
          >
        >().toBeNever();
        expectTypeOf<
          Extract<
            MiddlewareImpl.CommonServices<typeof databaseSchema, "query">,
            Controls
          >
        >().toEqualTypeOf<QueryTransactionContext.QueryTransactionContext>();
        expectTypeOf<
          Extract<
            MiddlewareImpl.CommonServices<typeof databaseSchema, "action">,
            Controls
          >
        >().toBeNever();
      },
    );

    yield* Test.fn(
      "rejects unavailable control requirements in middleware implementations",
    )(() => {
      class Everywhere extends MiddlewareSpec.MiddlewareSpec<Everywhere>()(
        "Everywhere",
        {
          functionTypes: { query: true, mutation: true, action: true },
        },
      ) {}
      class Transactions extends MiddlewareSpec.MiddlewareSpec<Transactions>()(
        "Transactions",
        {
          functionTypes: { query: true, mutation: true, action: false },
        },
      ) {}

      const implementation = boundMiddleware.make(Transactions, (handler) =>
        Effect.flatMap(
          QueryTransactionContext.QueryTransactionContext,
          () => handler,
        ),
      );
      Assert.strictEquals(Layer.isLayer(implementation), true);
      boundMiddleware.make(Everywhere, (handler) =>
        // @ts-expect-error All-function middleware cannot require transaction controls.
        // oxlint-disable-next-line effecttsgo/missing-effect-context -- The rule repeats the type error that @ts-expect-error asserts.
        Effect.flatMap(
          QueryTransactionContext.QueryTransactionContext,
          () => handler,
        ),
      );
      boundMiddleware.make(Transactions, (handler) =>
        // @ts-expect-error Queries cannot provide mutation-only controls.
        // oxlint-disable-next-line effecttsgo/missing-effect-context -- The rule repeats the type error that @ts-expect-error asserts.
        Effect.flatMap(
          MutationTransactionContext.MutationTransactionContext,
          () => handler,
        ),
      );
      boundMiddleware.makeByFunctionType(Everywhere, {
        // @ts-expect-error A query implementation cannot require mutation controls.
        // oxlint-disable-next-line effecttsgo/missing-effect-context -- The rule repeats the type error that @ts-expect-error asserts.
        query: (handler) =>
          Effect.flatMap(
            MutationTransactionContext.MutationTransactionContext,
            () => handler,
          ),
        mutation: (handler) =>
          Effect.flatMap(
            MutationTransactionContext.MutationTransactionContext,
            () => handler,
          ),
        // @ts-expect-error An action implementation cannot require query controls.
        // oxlint-disable-next-line effecttsgo/missing-effect-context -- The rule repeats the type error that @ts-expect-error asserts.
        action: (handler) =>
          Effect.flatMap(
            QueryTransactionContext.QueryTransactionContext,
            () => handler,
          ),
      });
    });

    yield* Test.fn(
      "allows URL reads but no storage writes in all-context and query+action middleware",
    )(() => {
      class ObserveStorage extends MiddlewareSpec.MiddlewareSpec<ObserveStorage>()(
        "ObserveStorage",
        {
          functionTypes: { query: true, mutation: true, action: true },
        },
      ) {}
      class ObserveQueryActionStorage extends MiddlewareSpec.MiddlewareSpec<ObserveQueryActionStorage>()(
        "ObserveQueryActionStorage",
        {
          functionTypes: { query: true, mutation: false, action: true },
        },
      ) {}
      const id = GenericId("_storage").make("storage-id");
      const read = Effect.gen(function* () {
        const storage = yield* Storage.Storage;
        return yield* storage.getUrl(id).pipe(Effect.orDie);
      });
      const upload = Effect.gen(function* () {
        const storage = yield* Storage.Storage;
        return yield* storage.generateUploadUrl;
      });
      const remove = Effect.gen(function* () {
        const storage = yield* Storage.Storage;
        return yield* storage.delete(id).pipe(Effect.orDie);
      });
      const get = Effect.gen(function* () {
        const storage = yield* Storage.Storage;
        return yield* storage.get(id).pipe(Effect.orDie);
      });
      const store = Effect.gen(function* () {
        const storage = yield* Storage.Storage;
        return yield* storage.store(new Blob());
      });

      type QueryAction = MiddlewareImpl.CommonServices<
        typeof databaseSchema,
        "query" | "action"
      >;
      expectTypeOf<Storage.Storage>().toExtend<AllFunctionTypes>();
      expectTypeOf<Storage.Storage>().toExtend<QueryAction>();
      expectTypeOf<
        Extract<AllFunctionTypes, StorageWriter | StorageActionWriter>
      >().toBeNever();

      boundMiddleware.make(ObserveStorage, (handler) =>
        Effect.andThen(read, handler),
      );
      boundMiddleware.make(ObserveQueryActionStorage, (handler) =>
        Effect.andThen(read, handler),
      );
      boundMiddleware.make(ObserveStorage, (handler) =>
        // @ts-expect-error All-context middleware cannot generate upload URLs.
        // oxlint-disable-next-line effecttsgo/missing-effect-context -- The rule repeats the type error that @ts-expect-error asserts.
        Effect.andThen(upload, handler),
      );
      boundMiddleware.make(ObserveStorage, (handler) =>
        // @ts-expect-error All-context middleware cannot delete blobs.
        // oxlint-disable-next-line effecttsgo/missing-effect-context -- The rule repeats the type error that @ts-expect-error asserts.
        Effect.andThen(remove, handler),
      );
      boundMiddleware.make(ObserveStorage, (handler) =>
        // @ts-expect-error All-context middleware cannot read blob contents.
        // oxlint-disable-next-line effecttsgo/missing-effect-context -- The rule repeats the type error that @ts-expect-error asserts.
        Effect.andThen(get, handler),
      );
      boundMiddleware.make(ObserveStorage, (handler) =>
        // @ts-expect-error All-context middleware cannot store blobs.
        // oxlint-disable-next-line effecttsgo/missing-effect-context -- The rule repeats the type error that @ts-expect-error asserts.
        Effect.andThen(store, handler),
      );
      boundMiddleware.make(ObserveQueryActionStorage, (handler) =>
        // @ts-expect-error Query+action middleware cannot generate upload URLs.
        // oxlint-disable-next-line effecttsgo/missing-effect-context -- The rule repeats the type error that @ts-expect-error asserts.
        Effect.andThen(upload, handler),
      );
      boundMiddleware.make(ObserveQueryActionStorage, (handler) =>
        // @ts-expect-error Query+action middleware cannot delete blobs.
        // oxlint-disable-next-line effecttsgo/missing-effect-context -- The rule repeats the type error that @ts-expect-error asserts.
        Effect.andThen(remove, handler),
      );
      boundMiddleware.make(ObserveQueryActionStorage, (handler) =>
        // @ts-expect-error Query+action middleware cannot read blob contents.
        // oxlint-disable-next-line effecttsgo/missing-effect-context -- The rule repeats the type error that @ts-expect-error asserts.
        Effect.andThen(get, handler),
      );
      boundMiddleware.make(ObserveQueryActionStorage, (handler) =>
        // @ts-expect-error Query+action middleware cannot store blobs.
        // oxlint-disable-next-line effecttsgo/missing-effect-context -- The rule repeats the type error that @ts-expect-error asserts.
        Effect.andThen(store, handler),
      );
    });

    yield* Test.fn(
      "allows blob operations in mutation/action middleware but not query intersections",
    )(() => {
      class WriteBlobs extends MiddlewareSpec.MiddlewareSpec<WriteBlobs>()(
        "WriteBlobs",
        {
          functionTypes: { query: false, mutation: true, action: true },
        },
      ) {}
      type MutationAction = MiddlewareImpl.CommonServices<
        typeof databaseSchema,
        "mutation" | "action"
      >;
      expectTypeOf<StorageActionWriter>().toExtend<MutationAction>();
      expectTypeOf<StorageActionWriter>().not.toExtend<QueryMutation>();

      boundMiddleware.make(WriteBlobs, (handler) =>
        Effect.gen(function* () {
          const storage = yield* Storage.Storage;
          const id = yield* storage.store(new Blob(["middleware"]));
          yield* storage.get(id).pipe(Effect.orDie);
          yield* storage.delete(id).pipe(Effect.orDie);
          return yield* handler;
        }),
      );
    });

    yield* Test.fn("provides JWT signing only to mutation-only middleware")(
      () => {
        type Signing = MutationAuth.MutationAuth;
        expectTypeOf<Signing>().toExtend<MutationOnly>();
        expectTypeOf<Signing>().not.toExtend<QueryMutation>();
        expectTypeOf<Signing>().not.toExtend<AllFunctionTypes>();
        expectTypeOf<Signing>().not.toExtend<
          MiddlewareImpl.CommonServices<
            typeof databaseSchema,
            "mutation" | "action"
          >
        >();
        expectTypeOf<Signing>().not.toExtend<
          MiddlewareImpl.CommonServices<
            typeof databaseSchema,
            "query" | "action"
          >
        >();
        class Sign extends MiddlewareSpec.MiddlewareSpec<Sign>()("Sign", {
          functionTypes: { query: false, mutation: true, action: false },
        }) {}
        boundMiddleware.make(Sign, (handler) =>
          Effect.flatMap(MutationAuth.MutationAuth, (auth) =>
            auth
              .signJwt({ claims: { aud: "service" }, expiresInSeconds: 60 })
              .pipe(Effect.andThen(handler)),
          ),
        );
      },
    );

    type MetadataServices =
      | ExecutionMetadata
      | RequestMetadata
      | TransactionMetadata;

    yield* Test.fn(
      "keeps only execution metadata common to all function types or query+action",
    )(() => {
      type QueryAction = MiddlewareImpl.CommonServices<
        typeof databaseSchema,
        "query" | "action"
      >;

      expectTypeOf<
        Extract<AllFunctionTypes, MetadataServices>
      >().toEqualTypeOf<ExecutionMetadata>();
      expectTypeOf<
        Extract<QueryAction, MetadataServices>
      >().toEqualTypeOf<ExecutionMetadata>();
      expectTypeOf<RequestMetadata>().not.toExtend<AllFunctionTypes>();
      expectTypeOf<TransactionMetadata>().not.toExtend<AllFunctionTypes>();
      expectTypeOf<RequestMetadata>().not.toExtend<QueryAction>();
      expectTypeOf<TransactionMetadata>().not.toExtend<QueryAction>();
    });

    yield* Test.fn(
      "shares transaction metrics but not request metadata across queries and mutations",
    )(() => {
      expectTypeOf<Extract<QueryMutation, MetadataServices>>().toEqualTypeOf<
        ExecutionMetadata | TransactionMetadata
      >();
      expectTypeOf<RequestMetadata>().not.toExtend<QueryMutation>();
    });

    yield* Test.fn(
      "shares request metadata but not transactions across mutations and actions",
    )(() => {
      type MutationAction = MiddlewareImpl.CommonServices<
        typeof databaseSchema,
        "mutation" | "action"
      >;

      expectTypeOf<Extract<MutationAction, MetadataServices>>().toEqualTypeOf<
        ExecutionMetadata | RequestMetadata
      >();
      expectTypeOf<TransactionMetadata>().not.toExtend<MutationAction>();
    });

    yield* Test.fn(
      "preserves the metadata capabilities of each individual function type",
    )(() => {
      type QueryOnly = MiddlewareImpl.CommonServices<
        typeof databaseSchema,
        "query"
      >;
      type ActionOnly = MiddlewareImpl.CommonServices<
        typeof databaseSchema,
        "action"
      >;

      expectTypeOf<Extract<QueryOnly, MetadataServices>>().toEqualTypeOf<
        ExecutionMetadata | TransactionMetadata
      >();
      expectTypeOf<
        Extract<MutationOnly, MetadataServices>
      >().toEqualTypeOf<MetadataServices>();
      expectTypeOf<Extract<ActionOnly, MetadataServices>>().toEqualTypeOf<
        ExecutionMetadata | RequestMetadata
      >();
      expectTypeOf<RequestMetadata>().not.toExtend<QueryOnly>();
      expectTypeOf<TransactionMetadata>().not.toExtend<ActionOnly>();
    });

    type ReaderService = DatabaseReaderModule.DatabaseReader<
      typeof databaseSchema
    >;
    type WriterService = DatabaseWriterModule.DatabaseWriter<
      typeof databaseSchema
    >;

    type AllFunctionTypes = MiddlewareImpl.CommonServices<
      typeof databaseSchema,
      "query" | "mutation" | "action"
    >;
    type QueryMutation = MiddlewareImpl.CommonServices<
      typeof databaseSchema,
      "query" | "mutation"
    >;
    type MutationOnly = MiddlewareImpl.CommonServices<
      typeof databaseSchema,
      "mutation"
    >;

    yield* Test.fn(
      "bounds all-function-types middleware to the auth/storage/runQuery intersection",
    )(() => {
      expectTypeOf<Extract<AllFunctionTypes, ReaderService>>().toBeNever();
      expectTypeOf<Extract<AllFunctionTypes, WriterService>>().toBeNever();
    });

    yield* Test.fn(
      "allows the database reader for query+mutation middleware, but never the writer",
    )(() => {
      expectTypeOf<
        Extract<QueryMutation, ReaderService>
      >().toEqualTypeOf<ReaderService>();
      expectTypeOf<Extract<QueryMutation, WriterService>>().toBeNever();
    });

    yield* Test.fn(
      "gives single-function-type middleware that type's full ctx union",
    )(() => {
      expectTypeOf<MutationOnly>().toEqualTypeOf<
        Handler.MutationServices<typeof databaseSchema>
      >();
    });

    yield* Test.fn(
      "puts the Provides obligation in the downstream effect's environment",
    )(() => {
      // The incoming effect requires `Viewer`, so an implementation that never
      // provides it cannot eliminate the requirement—its output environment
      // would keep `Viewer`, which `CommonServices` excludes.
      type Impl = MiddlewareSpec.MiddlewareImpl<Viewer, NoViewer, never>;
      type IncomingEnvironment = Effect.Services<Parameters<Impl>[0]>;

      expectTypeOf<IncomingEnvironment>().toEqualTypeOf<Viewer>();
    });

    yield* Test.fn("accepts a provides-sugar implementation within the bounds")(
      () => {
        const implementation = boundMiddleware.provides(
          ProvideViewer,
          Viewer,
          Effect.succeed({ username: "static" }),
        );
        Assert.strictEquals(Layer.isLayer(implementation), true);
      },
    );
  });

  yield* Test.suite("group assembly enforcement")(function* () {
    const viewerNameImpl = FunctionImpl.make(coveredGroup, "viewerName", () =>
      Effect.gen(function* () {
        const viewer = yield* Viewer;

        return viewer.username;
      }),
    );

    yield* Test.fn(
      "keeps the middleware implementation as a layer requirement until provided",
    )(() => {
      const missingMiddleware = GroupImpl.make(coveredGroup).pipe(
        Layer.provide(viewerNameImpl),
      );

      type Requirements = Layer.Services<typeof missingMiddleware>;

      // `GroupImpl.finalize` demands `RIn = never`, so this leftover
      // requirement is exactly what rejects an unprovided middleware at the
      // impl author's site.
      expectTypeOf<
        Extract<Requirements, MiddlewareImpl.MiddlewareImpl<"ProvideViewer">>
      >().toEqualTypeOf<MiddlewareImpl.MiddlewareImpl<"ProvideViewer">>();
    });

    yield* Test.fn(
      "throws at build time when a middleware implementation is missing",
    )(() => {
      const missingMiddleware = GroupImpl.make(coveredGroup).pipe(
        Layer.provide(viewerNameImpl),
        Layer.provide(
          Layer.succeed(
            MiddlewareImpl.MiddlewareImpl({ middlewareKey: "ProvideViewer" }),
            { middlewareKey: "ProvideViewer" },
          ),
        ),
      );

      assertThrows(
        () =>
          RegisteredFunctions.buildForGroup<typeof coveredGroup>(
            tableNames,
            GroupImpl.finalize(missingMiddleware),
          ),
        /Middleware "ProvideViewer" is attached to this group's spec, but no implementation was provided/,
      );
    });

    yield* Test.fn(
      "builds registered functions when the middleware implementation is provided",
    )(() => {
      const provideViewerLive = boundMiddleware.provides(
        ProvideViewer,
        Viewer,
        Effect.succeed({ username: "static" }),
      );

      const registered = RegisteredFunctions.buildForGroup<typeof coveredGroup>(
        tableNames,
        GroupImpl.make(coveredGroup).pipe(
          Layer.provide(viewerNameImpl),
          Layer.provide(provideViewerLive),
          GroupImpl.finalize,
        ),
      );

      Assert.defined(registered.viewerName);
    });
  });

  yield* Test.suite("registry key namespacing")(function* () {
    yield* Test.fn(
      "registers a middleware keyed like a function name without collision",
    )(() => {
      class Clash extends MiddlewareSpec.MiddlewareSpec<Clash>()("clash", {
        functionTypes: { query: true, mutation: true, action: true },
      }) {}

      const clashFunction = FunctionSpec.publicQuery({
        name: "clash",
        returns: () => Schema.String,
      });

      const group = GroupSpec.make()
        .middleware(Clash)
        .addFunction(clashFunction);

      const groupLayer = GroupImpl.make(group).pipe(
        Layer.provide(
          FunctionImpl.make(group, "clash", () => Effect.succeed("ok")),
        ),
        Layer.provide(boundMiddleware.make(Clash, (handler) => handler)),
        GroupImpl.finalize,
      );

      const registered = RegisteredFunctions.buildForGroup<typeof group>(
        tableNames,
        groupLayer,
      );

      Assert.defined(registered.clash);
    });
  });
});
