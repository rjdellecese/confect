import * as Result from "effect/Result";
import * as Str from "effect/String";
import * as FunctionSpec from "@confect/core/FunctionSpec";
import { GenericId } from "@confect/core/GenericId";
import * as IdScope from "@confect/core/IdScope";
import * as SchemaToValidator from "@confect/core/SchemaToValidator";
import * as DatabaseSchema from "@confect/server/DatabaseSchema";
import type { MutationAuth } from "@confect/server/MutationAuth";
import type * as DataModel from "@confect/server/DataModel";
import * as DocumentIds from "@confect/server/DocumentIds";
import * as FunctionRegistryItem from "@confect/server/FunctionRegistryItem";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import * as Storage from "@confect/server/Storage";
import type * as StorageActionWriter from "@confect/server/StorageActionWriter";
import type { BlobNotFoundError } from "@confect/server/BlobNotFoundError";
import * as Layer from "effect/Layer";
import {
  afterEach,
  assert,
  describe,
  expect,
  expectTypeOf,
  it,
} from "@effect/vitest";
import * as Convex from "convex/server";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CommitTsPlaceholder } from "convex/values";
import { vi } from "vitest";
import { convexDeploymentExport } from "./convexDeploymentExport";

afterEach(() => vi.restoreAllMocks());

const handler = () => Effect.succeed("ok");
const forwardedHandler = () => Promise.resolve("forwarded");
const unexpected = (): never =>
  expect.unreachable("Unexpected Convex context call");
const unexpectedReader = {
  get: unexpected,
  query: unexpected,
  normalizeId: unexpected,
};
const mutationCtx = <
  ConvexDataModel extends Convex.GenericDataModel,
>(): Convex.GenericMutationCtx<ConvexDataModel> => ({
  db: {
    ...unexpectedReader,
    system: unexpectedReader,
    insert: unexpected,
    patch: unexpected,
    replace: unexpected,
    delete: unexpected,
    vars: { commitTs: new CommitTsPlaceholder() },
  },
  auth: { getUserIdentity: unexpected, signJwt: unexpected },
  storage: {
    getUrl: unexpected,
    getMetadata: unexpected,
    generateUploadUrl: unexpected,
    delete: unexpected,
    get: unexpected,
    store: unexpected,
  },
  scheduler: { runAfter: unexpected, runAt: unexpected, cancel: unexpected },
  runQuery: unexpected,
  runMutation: unexpected,
  meta: {
    getFunctionMetadata: unexpected,
    getTransactionMetrics: unexpected,
    getDeploymentMetadata: unexpected,
    getSnapshotTs: unexpected,
    getRequestMetadata: unexpected,
  },
});
const appMutationLayer = (
  ctx: Convex.GenericMutationCtx<Record<never, never>>,
) => RegisteredConvexFunction.mutationLayer([], ctx);

vi.mock("convex/server", (importOriginal) =>
  importOriginal<typeof Convex>().then((original) => ({
    ...original,
    queryGeneric: vi.fn<typeof original.queryGeneric>(original.queryGeneric),
    internalQueryGeneric: vi.fn<typeof original.internalQueryGeneric>(
      original.internalQueryGeneric,
    ),
    mutationGeneric: vi.fn<typeof original.mutationGeneric>(
      original.mutationGeneric,
    ),
    internalMutationGeneric: vi.fn<typeof original.internalMutationGeneric>(
      original.internalMutationGeneric,
    ),
    actionGeneric: vi.fn<typeof original.actionGeneric>(original.actionGeneric),
    internalActionGeneric: vi.fn<typeof original.internalActionGeneric>(
      original.internalActionGeneric,
    ),
  })),
);

describe("make", () => {
  it("provides application services when no mutation target is specified", () => {
    expectTypeOf<MutationAuth>().toExtend<
      Layer.Success<ReturnType<typeof appMutationLayer>>
    >();
  });

  it("rejects a component with the app scope before creating a registration or mutation layer", () => {
    const target = { kind: "component", scope: IdScope.app } as const;
    const item = FunctionRegistryItem.make({
      functionSpec: FunctionSpec.publicQuery({
        name: "get",
        returns: () => Schema.Null,
      }),
      groupMiddlewareAttachments: [],
      handler: () => Effect.succeed(null),
    });
    assert(item._tag === "Confect");
    expect(() => RegisteredConvexFunction.make([], item, [], target)).toThrow(
      DatabaseSchema.InvalidDatabaseTargetError,
    );
    expect(() =>
      RegisteredConvexFunction.mutationLayer(
        [],
        mutationCtx<Record<never, never>>(),
        target,
      ),
    ).toThrow(DatabaseSchema.InvalidDatabaseTargetError);
  });

  it.effect(
    "provides component-scoped Blob storage to mutation handlers",
    () => {
      const scope = IdScope.component("mutation-storage");
      const schema = DatabaseSchema.make({}, { kind: "component", scope });
      const blob = new Blob(["component mutation"]);
      const store = vi
        .fn<Convex.StorageWriter["store"]>()
        .mockResolvedValue(GenericId("_storage").make("storage-id"));
      const get = vi.fn<Convex.StorageWriter["get"]>().mockResolvedValue(blob);
      const native =
        mutationCtx<
          DataModel.ToConvexDataModel<
            DataModel.FromDatabaseSchema<typeof schema>
          >
        >();
      const ctx = { ...native, storage: { ...native.storage, store, get } };
      return Effect.gen(function* () {
        const services = yield* Layer.build(
          RegisteredConvexFunction.mutationLayer<typeof schema>(
            [],
            ctx,
            schema.target,
          ),
        );
        const program = Effect.gen(function* () {
          const storage = yield* Storage.Storage.forScope<typeof scope>();
          const id = yield* storage.store(blob);
          expectTypeOf(id).toEqualTypeOf<GenericId<"_storage", typeof scope>>();
          const stored = yield* storage.get(id);
          expect(stored).toBe(blob);
          expect(store).toHaveBeenCalledExactlyOnceWith(blob, undefined);
          expect(get).toHaveBeenCalledExactlyOnceWith("storage-id");
        });
        expectTypeOf(program).toEqualTypeOf<
          Effect.Effect<
            void,
            BlobNotFoundError,
            | Storage.ForScope<typeof scope>
            | StorageActionWriter.ForScope<typeof scope>
          >
        >();
        yield* program.pipe(Effect.provideContext(services));
      }).pipe(Effect.scoped);
    },
  );

  const componentScope = IdScope.component("counter");
  const own = GenericId("items", componentScope);
  const foreign = GenericId("items");
  const scopedOptions = {
    name: "scoped",
    args: () => ({ own, foreign }),
    returns: () => own,
  };
  it.each([
    { name: "query", spec: FunctionSpec.publicQuery(scopedOptions) },
    { name: "mutation", spec: FunctionSpec.publicMutation(scopedOptions) },
    { name: "action", spec: FunctionSpec.publicAction(scopedOptions) },
  ])("preserves component scope in lazy $name validators", ({ spec }) => {
    const scope = componentScope;
    const item = FunctionRegistryItem.make({
      functionSpec: spec,
      groupMiddlewareAttachments: [],
      handler: (args) => Effect.succeed(args.own),
    });
    assert(item._tag === "Confect");
    const compileArgs = vi.spyOn(SchemaToValidator, "compileArgsSchema");
    const compileReturns = vi.spyOn(SchemaToValidator, "compileReturnsSchema");
    const registered = RegisteredConvexFunction.make([], item, [], {
      kind: "component",
      scope,
    });
    expect(compileArgs).not.toHaveBeenCalled();
    expect(compileReturns).not.toHaveBeenCalled();
    expect(
      Result.getOrThrow(
        Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(
          convexDeploymentExport(registered, "exportArgs"),
        ),
      ),
    ).toEqual({
      type: "object",
      value: {
        own: { fieldType: { type: "id", tableName: "items" }, optional: false },
        foreign: { fieldType: { type: "string" }, optional: false },
      },
    });
    expect(
      Result.getOrThrow(
        Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(
          convexDeploymentExport(registered, "exportReturns"),
        ),
      ),
    ).toEqual({
      type: "id",
      tableName: "items",
    });
    convexDeploymentExport(registered, "exportArgs");
    convexDeploymentExport(registered, "exportReturns");
    expect(compileArgs).toHaveBeenCalledExactlyOnceWith(item.args, scope);
    expect(compileReturns).toHaveBeenCalledExactlyOnceWith(item.returns, scope);
  });

  it.effect.each([
    {
      name: "query",
      spec: FunctionSpec.publicQuery({
        name: "parse",
        returns: () => Schema.String,
      }),
    },
    {
      name: "mutation",
      spec: FunctionSpec.publicMutation({
        name: "parse",
        returns: () => Schema.String,
      }),
    },
  ])("provides scoped DocumentIds to a component $name", ({ spec }) =>
    Effect.gen(function* () {
      const scope = IdScope.component("@example/files");
      const database = DatabaseSchema.make({}, { kind: "component", scope });
      const item = FunctionRegistryItem.make({
        functionSpec: spec,
        groupMiddlewareAttachments: [],
        handler: () =>
          Effect.gen(function* () {
            const ids = yield* DocumentIds.DocumentIds<typeof database>();
            const id = yield* ids.parse("_storage", "file-id");
            expectTypeOf(id).toEqualTypeOf<
              Option.Option<GenericId<"_storage", typeof scope>>
            >();
            return Option.getOrThrow(id);
          }),
      });
      assert(item._tag === "Confect");
      const definition = RegisteredConvexFunction.prepare(
        [],
        item,
        [],
        database.target,
      );
      assert(
        definition._tag === "PublicQuery" ||
          definition._tag === "PublicMutation",
      );
      type Model = DataModel.ToConvexDataModel<
        DataModel.FromDatabaseSchema<DatabaseSchema.AnyWithProps>
      >;
      const native = mutationCtx<Model>();
      const ctx: Convex.GenericMutationCtx<Model> = {
        ...native,
        db: {
          ...native.db,
          system: {
            ...native.db.system,
            normalizeId: (tableName, input) => GenericId(tableName).make(input),
          },
        },
      };
      const normalizeId = vi.spyOn(ctx.db.system, "normalizeId");
      const result = yield* Effect.promise(() => definition.handler(ctx, {}));
      expect(result).toBe("file-id");
      expect(normalizeId).toHaveBeenCalledExactlyOnceWith(
        "_storage",
        "file-id",
      );
    }),
  );

  it("limits preparation to the six isolate registration kinds", () => {
    expectTypeOf<
      ReturnType<typeof RegisteredConvexFunction.prepare>["_tag"]
    >().toEqualTypeOf<
      | "PublicQuery"
      | "InternalQuery"
      | "PublicMutation"
      | "InternalMutation"
      | "PublicAction"
      | "InternalAction"
    >();
    expectTypeOf<
      Parameters<typeof RegisteredConvexFunction.make>["length"]
    >().toEqualTypeOf<2 | 3 | 4>();
  });
  const options = {
    name: "get",
    args: () => ({ value: Schema.String }),
    returns: () => Schema.String,
  };
  it.each([
    {
      name: "public query",
      spec: FunctionSpec.publicQuery(options),
      register: Convex.queryGeneric,
    },
    {
      name: "internal query",
      spec: FunctionSpec.internalQuery(options),
      register: Convex.internalQueryGeneric,
    },
    {
      name: "public mutation",
      spec: FunctionSpec.publicMutation(options),
      register: Convex.mutationGeneric,
    },
    {
      name: "internal mutation",
      spec: FunctionSpec.internalMutation(options),
      register: Convex.internalMutationGeneric,
    },
    {
      name: "public action",
      spec: FunctionSpec.publicAction(options),
      register: Convex.actionGeneric,
    },
    {
      name: "internal action",
      spec: FunctionSpec.internalAction(options),
      register: Convex.internalActionGeneric,
    },
  ])(
    "prepares a closed definition and registers a $name handler",
    ({ spec, register }) => {
      const item = FunctionRegistryItem.make({
        functionSpec: spec,
        groupMiddlewareAttachments: [],
        handler,
      });
      assert(item._tag === "Confect");
      const compileArgs = vi.spyOn(SchemaToValidator, "compileArgsSchema");
      const compileReturns = vi.spyOn(
        SchemaToValidator,
        "compileReturnsSchema",
      );
      const registration = vi.mocked(register);
      registration.mockClear();
      const prepared = RegisteredConvexFunction.prepare([], item);
      expect(registration).not.toHaveBeenCalled();
      expect(Str.toLowerCase(prepared._tag)).toBe(
        `${spec.functionVisibility}${spec.runtimeAndFunctionType.functionType}`,
      );
      const registered = RegisteredConvexFunction.register({
        ...prepared,
        handler: forwardedHandler,
      });
      expect(compileArgs).not.toHaveBeenCalled();
      expect(compileReturns).not.toHaveBeenCalled();
      expect(registration).toHaveBeenCalledOnce();
      const [preparedCall] = registration.mock.calls;
      assert(preparedCall);
      const boundary = preparedCall[0];
      assert(typeof boundary !== "function");
      expect(Object.is(boundary, prepared)).toBe(false);
      expect(boundary.handler).toBe(forwardedHandler);
      expect(Object.getOwnPropertyDescriptor(boundary, "args")).toMatchObject({
        get: expect.any(Function),
      });
      expect(
        Object.getOwnPropertyDescriptor(boundary, "returns"),
      ).toMatchObject({
        get: expect.any(Function),
      });
      const argsJson = convexDeploymentExport(registered, "exportArgs");
      expect(compileArgs).toHaveBeenCalledOnce();
      expect(compileReturns).not.toHaveBeenCalled();
      const returnsJson = convexDeploymentExport(registered, "exportReturns");
      expect(compileReturns).toHaveBeenCalledOnce();
      expect(convexDeploymentExport(registered, "exportArgs")).toBe(argsJson);
      expect(convexDeploymentExport(registered, "exportReturns")).toBe(
        returnsJson,
      );
      expect(compileArgs).toHaveBeenCalledOnce();
      expect(compileReturns).toHaveBeenCalledOnce();
      expect(
        Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(
          argsJson,
        ).pipe(Result.getOrThrow),
      ).toEqual({
        type: "object",
        value: { value: { fieldType: { type: "string" }, optional: false } },
      });
      expect(
        Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(
          returnsJson,
        ).pipe(Result.getOrThrow),
      ).toEqual({ type: "string" });
      registration.mockClear();
      RegisteredConvexFunction.make([], item);
      expect(registration).toHaveBeenCalledOnce();
      const [call] = registration.mock.calls;
      assert(call);
      const [definition] = call;
      assert(typeof definition !== "function");
      expect(definition.args).toEqual(prepared.args());
      expect(definition.returns).toEqual(prepared.returns());
      expect(item.handler).toBe(handler);
    },
  );
});
