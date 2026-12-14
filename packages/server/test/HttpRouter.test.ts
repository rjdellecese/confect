import * as DatabaseSchema from "@confect/server/DatabaseSchema";
import type * as DataModel from "@confect/server/DataModel";
import type * as ActionCtx from "@confect/server/ActionCtx";
import * as HttpRouter_ from "@confect/server/HttpRouter";
import * as Table from "@confect/server/Table";
import * as VectorSearch from "@confect/server/VectorSearch";
import type * as DatabaseWriter from "@confect/server/DatabaseWriter";
import type * as MutationAuth from "@confect/server/MutationAuth";
import * as Auth from "@confect/server/Auth";
import type * as TransactionMetadata from "@confect/server/TransactionMetadata";
import {
  afterEach,
  assert,
  describe,
  expect,
  expectTypeOf,
  it,
} from "@effect/vitest";
import type { GenericId } from "convex/values";
import { httpRouter } from "convex/server";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { vi } from "vitest";

afterEach(() => vi.unstubAllEnvs());

const mount = <S extends DatabaseSchema.AnyWithProps>(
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

describe("HttpRouter", () => {
  it("rejects app routers at the generated component boundary, including after type erasure", () => {
    const component = DatabaseSchema.make({}, "definition:counter");
    const routes = HttpRouter.add("GET", "/", HttpServerResponse.empty());
    const app = HttpRouter_.make<typeof component>(routes);
    const native = httpRouter();
    const erased: typeof native = app;
    expectTypeOf<[typeof app]>().not.toExtend<
      Parameters<typeof HttpRouter_.forComponent>
    >();
    expect(HttpRouter_.forComponent(native)).toBe(native);
    expect(() => HttpRouter_.forComponent(erased)).toThrow(
      "HttpRouter.makeComponent",
    );
  });

  it.effect(
    "routes relative to each installation while preserving request data",
    () =>
      Effect.gen(function* () {
        const component = DatabaseSchema.make({}, "definition:counter");
        const routes = HttpRouter.add("POST", "/echo", (request) =>
          Effect.gen(function* () {
            const auth = yield* Effect.serviceOption(Auth.Auth);
            const body = yield* request.text;
            return HttpServerResponse.text(
              `${request.url} ${request.originalUrl} ${body} ${Option.isSome(auth)}`,
            );
          }),
        );
        const router = routes.pipe(
          HttpRouter_.makeComponent<typeof component>,
          HttpRouter_.forComponent,
        );
        const match = router.lookup("/echo", "POST");
        assert(match);
        const endpoint = match[0] as (typeof match)[0] & {
          invokeHttpAction(request: Request): Promise<Response>;
        };
        for (const prefix of ["/left", "/right/nested"]) {
          vi.stubEnv("CONVEX_SITE_URL", `https://convex.site${prefix}`);
          const url = `https://public.example${prefix}/echo?message=one%20two`;
          const response = yield* Effect.promise(() =>
            endpoint.invokeHttpAction(
              new Request(url, { method: "POST", body: "payload" }),
            ),
          );
          expect(response.status).toBe(200);
          const text = yield* Effect.promise(() => response.text());
          expect(text).toBe(`/echo?message=one%20two ${url} payload false`);
        }
        const appOnly = HttpRouter.add(
          "GET",
          "/me",
          Effect.as(Auth.Auth, HttpServerResponse.empty()),
        );
        expectTypeOf<typeof appOnly>().not.toExtend<
          HttpRouter_.Routes<typeof component>
        >();
        expectTypeOf<typeof appOnly>().toExtend<HttpRouter_.Routes>();
      }),
  );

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
