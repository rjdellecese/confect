import * as DatabaseSchema from "@confect/server/DatabaseSchema";
import type { GenericId as ConfectId } from "@confect/core";
import { IdScope } from "@confect/core";
import * as Auth from "@confect/server/Auth";
import type * as StorageReader from "@confect/server/StorageReader";
import type * as Scheduler from "@confect/server/Scheduler";
import type * as DataModel from "@confect/server/DataModel";
import type * as ActionCtx from "@confect/server/ActionCtx";
import * as HttpRouter_ from "@confect/server/HttpRouter";
import * as Table from "@confect/server/Table";
import * as VectorSearch from "@confect/server/VectorSearch";
import type * as DatabaseWriter from "@confect/server/DatabaseWriter";
import type * as MutationAuth from "@confect/server/MutationAuth";
import type * as TransactionMetadata from "@confect/server/TransactionMetadata";
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import type { GenericId } from "convex/values";
import type {
  GenericActionCtx,
  GenericDataModel,
  PublicHttpAction,
} from "convex/server";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { vi } from "vitest";

const mount = <S extends DatabaseSchema.AnyApp>(
  search: VectorSearch.VectorSearchTag<DataModel.FromDatabaseSchema<S>>,
) =>
  HttpRouter_.make<S>(
    HttpRouter.add(
      "GET",
      "/health",
      Effect.as(search, HttpServerResponse.text("ok")),
    ),
  );

const embeddingFields = () =>
  Schema.Struct({ embedding: Schema.Array(Schema.Finite) });

const unexpected = (): never =>
  expect.unreachable("Unexpected Convex context call");

describe("HttpRouter", () => {
  const documents = Table.make(() =>
    Schema.Struct({
      embedding: Schema.Array(Schema.Finite),
      category: Schema.String,
      text: Schema.String,
    }),
  )
    .index("by_category", ["category"])
    .vectorIndex("embedding", {
      vectorField: "embedding",
      filterFields: ["category"],
      dimensions: 2,
    })("documents");
  const schema = DatabaseSchema.make({ documents });
  const otherSchema = DatabaseSchema.make({});
  const wrongIndexSchema = DatabaseSchema.make({
    documents: Table.make(() =>
      Schema.Struct({ embedding: Schema.Array(Schema.Finite) }),
    ).vectorIndex("other", { vectorField: "embedding", dimensions: 2 })(
      "documents",
    ),
  });
  type Model = DataModel.FromDatabaseSchema<typeof schema>;
  const Search = VectorSearch.VectorSearch<Model>();

  it.effect(
    "matches literal installation paths before interpreting route patterns",
    () =>
      Effect.gen(function* () {
        vi.stubEnv(
          "CONVEX_SITE_URL",
          "https://example.test/team%20docs/v1::blue/",
        );
        try {
          const scope = IdScope.component("routes");
          const http = HttpRouter_.forSchema({ kind: "component", scope })(
            HttpRouter.add(
              "GET",
              "/items/:id",
              HttpRouter.params.pipe(Effect.flatMap(HttpServerResponse.json)),
            ),
          );
          const action = http.lookup(
            "/items/42",
            "GET",
          )![0] as PublicHttpAction & {
            _handler: (
              ctx: GenericActionCtx<GenericDataModel>,
              request: Request,
            ) => Promise<Response>;
          };
          const ctx: GenericActionCtx<GenericDataModel> = {
            runQuery: unexpected,
            runMutation: unexpected,
            runAction: unexpected,
            vectorSearch: unexpected,
            scheduler: {
              runAfter: unexpected,
              runAt: unexpected,
              cancel: unexpected,
            },
            auth: { getUserIdentity: unexpected },
            storage: {
              getUrl: unexpected,
              getMetadata: unexpected,
              generateUploadUrl: unexpected,
              delete: unexpected,
              get: unexpected,
              store: unexpected,
            },
            meta: {
              getFunctionMetadata: unexpected,
              getDeploymentMetadata: unexpected,
              getRequestMetadata: unexpected,
            },
          };
          const response = yield* Effect.promise(() =>
            action._handler(
              ctx,
              new Request("https://example.test/team%20docs/v1::blue/items/42"),
            ),
          );
          expect(response.status).toBe(200);
          const params = yield* Effect.promise(() => response.json());
          expect(params).toEqual({ id: "42" });
        } finally {
          vi.unstubAllEnvs();
        }
      }),
  );

  it("checks vector-search route requirements against a type-only schema", () => {
    const routes = HttpRouter.add(
      "GET",
      "/search",
      Effect.gen(function* () {
        const search = yield* Search;
        expectTypeOf<
          Parameters<typeof search>[0]
        >().toEqualTypeOf<"documents">();
        expectTypeOf<
          Parameters<typeof search>[1]
        >().toEqualTypeOf<"embedding">();
        const result = search("documents", "embedding", {
          vector: [1, 0],
          limit: 10,
          filter: (q) => {
            expectTypeOf<
              Parameters<typeof q.eq>[0]
            >().toEqualTypeOf<"category">();
            expectTypeOf<Parameters<typeof q.eq>[1]>().toEqualTypeOf<string>();
            return q.eq("category", "public");
          },
        });
        expectTypeOf(result).toEqualTypeOf<
          Effect.Effect<Array<{ _id: GenericId<"documents">; _score: number }>>
        >();
        const results = yield* result;
        return yield* HttpServerResponse.json(results);
      }),
    );
    expectTypeOf<typeof routes>().toExtend<HttpRouter_.Routes<typeof schema>>();
    expectTypeOf<typeof routes>().not.toExtend<HttpRouter_.Routes>();
    expectTypeOf<[typeof routes]>().toExtend<
      Parameters<typeof HttpRouter_.make<typeof schema>>
    >();
    expectTypeOf<typeof routes>().not.toExtend<
      HttpRouter_.Routes<typeof otherSchema>
    >();
    expectTypeOf<[typeof routes]>().not.toExtend<
      Parameters<typeof HttpRouter_.make<typeof otherSchema>>
    >();
    expectTypeOf<typeof routes>().not.toExtend<
      HttpRouter_.Routes<typeof wrongIndexSchema>
    >();
    HttpRouter_.make<typeof schema>(routes);
  });

  it("accepts routes without a schema value or type argument", () => {
    const routes: HttpRouter_.Routes = HttpRouter.add(
      "GET",
      "/health",
      HttpServerResponse.text("ok"),
    );
    expectTypeOf<[typeof routes]>().toExtend<
      Parameters<typeof HttpRouter_.make>
    >();
    expectTypeOf<
      Parameters<typeof HttpRouter_.make>["length"]
    >().toEqualTypeOf<1>();
    expectTypeOf<typeof routes>().toExtend<HttpRouter_.Routes<typeof schema>>();
    HttpRouter_.make(routes);
  });

  it("preserves component vector IDs and excludes application services", () => {
    const scope = IdScope.component("@example/search");
    const componentSchema = DatabaseSchema.make(
      {
        documents: Table.make(() =>
          Schema.Struct({ embedding: Schema.Array(Schema.Finite) }),
        ).vectorIndex("embedding", {
          vectorField: "embedding",
          dimensions: 2,
        })("documents", scope),
      },
      { kind: "component", scope },
    );
    type ComponentModel = DataModel.FromDatabaseSchema<typeof componentSchema>;
    type Services = HttpRouter_.Services<typeof componentSchema>;
    expectTypeOf<Auth.Auth>().not.toExtend<Services>();
    expectTypeOf<StorageReader.StorageReader>().not.toExtend<Services>();
    expectTypeOf<Scheduler.Scheduler>().not.toExtend<Services>();
    expectTypeOf<StorageReader.ForScope<typeof scope>>().toExtend<Services>();
    expectTypeOf<Scheduler.ForScope<typeof scope>>().toExtend<Services>();
    const routes = HttpRouter.add(
      "GET",
      "/search",
      Effect.gen(function* () {
        const search = yield* VectorSearch.VectorSearch<ComponentModel>();
        const matches = yield* search("documents", "embedding", {
          vector: [1, 0],
          limit: 10,
        });
        expectTypeOf<(typeof matches)[number]["_id"]>().toEqualTypeOf<
          ConfectId.GenericId<"documents", typeof scope>
        >();
        return yield* HttpServerResponse.json(matches);
      }),
    );
    expectTypeOf<typeof routes>().not.toExtend<
      HttpRouter_.Routes<typeof schema>
    >();
    // @ts-expect-error The application entry point cannot supply component services.
    HttpRouter_.make<typeof componentSchema>(routes);
    HttpRouter_.forSchema<typeof componentSchema>(componentSchema.target)(
      routes,
    );
    const authenticated = HttpRouter.add(
      "GET",
      "/auth",
      Auth.Auth.pipe(Effect.as(HttpServerResponse.text("unexpected"))),
    );
    expectTypeOf<typeof authenticated>().not.toExtend<
      HttpRouter_.Routes<typeof componentSchema>
    >();
  });

  it("keeps non-HTTP capabilities unavailable", () => {
    type Services = HttpRouter_.Services<typeof schema>;
    expectTypeOf<HttpRouter_.Services>().toEqualTypeOf<
      Exclude<Services, VectorSearch.VectorSearch<Model>>
    >();
    expectTypeOf<VectorSearch.VectorSearch<Model>>().toExtend<Services>();
    expectTypeOf<VectorSearch.VectorSearch<Model>>().not.toExtend<
      HttpRouter_.Services<typeof otherSchema>
    >();
    expectTypeOf<
      DatabaseWriter.DatabaseWriter<typeof schema>
    >().not.toExtend<Services>();
    expectTypeOf<MutationAuth.MutationAuth>().not.toExtend<Services>();
    expectTypeOf<TransactionMetadata.TransactionMetadata>().not.toExtend<Services>();
    expectTypeOf<
      ActionCtx.ActionCtx<DataModel.ToConvexDataModel<Model>>
    >().not.toExtend<Services>();
  });

  it("allows a generic schema's vector search in its HTTP handlers", () => {
    expect(
      mount<typeof schema>(Search).lookup("/health", "GET"),
    ).not.toBeNull();
  });

  it("does not evaluate or alter table schemas when constructing a router", () => {
    const fields = vi.fn<typeof embeddingFields>(embeddingFields);
    const table = Table.make(fields).vectorIndex("embedding", {
      vectorField: "embedding",
      dimensions: 2,
    })("lazy");
    const tables = { lazy: table };
    const lazySchema = DatabaseSchema.make(tables);
    const routes = HttpRouter.add(
      "GET",
      "/search",
      Effect.gen(function* () {
        const search =
          yield* VectorSearch.VectorSearch<
            DataModel.FromDatabaseSchema<typeof lazySchema>
          >();
        const matches = yield* search("lazy", "embedding", {
          vector: [0, 1],
          limit: 1,
        });
        return yield* HttpServerResponse.json(matches);
      }),
    );
    HttpRouter_.make<typeof lazySchema>(routes);
    expect(fields).not.toHaveBeenCalled();
    expect(DatabaseSchema.tables(lazySchema)).toBe(tables);
    expect(DatabaseSchema.tables(lazySchema).lazy).toBe(table);
  });
});
