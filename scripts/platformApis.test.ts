import { expect, it, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { vi } from "vitest";
import * as DeploymentApi from "../packages/platform/src/internal/_generated/DeploymentApi.js";
import * as ManagementApi from "../packages/platform/src/internal/_generated/ManagementApi.js";
import * as FetchStub from "../packages/platform/test/FetchStub";
import {
  acceptAnySuccess,
  adjust,
  brand,
  fetchDocument,
  mergeAllOf,
  omitNullQueryValues,
} from "./platformApis";
import type { Document } from "./platformApis";

const stubDocument = (response: Response) => {
  const bodyUsedOnAbort = vi.fn<(bodyUsed: boolean) => void>();
  const client = FetchStub.make((request) => {
    request.signal.addEventListener("abort", () =>
      bodyUsedOnAbort(response.bodyUsed),
    );
    return Promise.resolve(response);
  });
  const fetch = fetchDocument({
    document: "management",
    sha256: "1f7b61c52c664d551376cf25d7c387f8c0832ba9fe00995f7d12dd1909ea0de5",
  }).pipe(Effect.provideServiceEffect(HttpClient.HttpClient, client));
  return { fetch, bodyUsedOnAbort };
};

layer(Digest.layerWebCrypto)("fetchDocument", (test) => {
  test.effect(
    "releases a failed document request without reading the body",
    () =>
      Effect.gen(function* () {
        const { fetch, bodyUsedOnAbort } = stubDocument(
          new Response("unavailable", { status: 503 }),
        );
        const error = yield* Effect.flip(fetch);
        expect(error).toMatchObject({
          _tag: "HttpClientError",
          reason: { _tag: "StatusCodeError", response: { status: 503 } },
        });
        expect(bodyUsedOnAbort).toHaveBeenCalledExactlyOnceWith(false);
      }),
  );

  test.effect("reads the pinned document before releasing the request", () =>
    Effect.gen(function* () {
      const { fetch, bodyUsedOnAbort } = stubDocument(
        new Response('{"openapi":"3.1.0"}'),
      );
      const document = yield* fetch;
      expect(document).toEqual({ openapi: "3.1.0" });
      expect(bodyUsedOnAbort).toHaveBeenCalledExactlyOnceWith(true);
    }),
  );

  test.effect("releases the document request when reading its body fails", () =>
    Effect.gen(function* () {
      const response = new Response("already consumed");
      yield* Effect.promise(() => response.text());
      const { fetch, bodyUsedOnAbort } = stubDocument(response);
      const error = yield* Effect.flip(fetch);
      expect(error).toMatchObject({
        _tag: "HttpClientError",
        reason: { _tag: "DecodeError" },
      });
      expect(bodyUsedOnAbort).toHaveBeenCalledExactlyOnceWith(true);
    }),
  );
});

const s3 = {
  logStreamType: "s3Export",
  id: "mirror",
  status: { type: "active" },
  bucket: "exports",
  region: "us-east-1",
  prefix: null,
  roleArn: "arn:aws:iam::123456789012:role/convex/ConvexIntegrations-example",
  roleExternalId: "example",
  selection: { _other: "included", billing: "excluded" },
};

it("merges allOf parts into one object and ignores undocumented fields", () => {
  const decoded = Schema.decodeUnknownResult(DeploymentApi.LogStreamConfig)({
    ...s3,
    secretAccessKey: "write-only",
  });
  expect(decoded).toEqual(Result.succeed(s3));
});

it.each([
  { id: undefined },
  { status: { type: "failed" } },
  { logStreamType: "webhook" },
  { roleExternalId: null },
  { selection: "included" },
])("rejects a log stream that misses a merged requirement: %j", (overrides) => {
  const result = Schema.decodeUnknownResult(DeploymentApi.LogStreamConfig)({
    ...s3,
    ...overrides,
  });
  expect(result._tag).toBe("Failure");
});

const deployKey = {
  id: 1,
  name: "ci",
  creationTime: 1_700_000_000_000,
  allowedActions: ["deployment:deploy", "deployment:introduced-later"],
};

it("reads deploy key actions newer than the document and still checks issued ones", () => {
  expect(
    Schema.decodeResult(ManagementApi.PlatformDeployKeyResponse)(deployKey),
  ).toEqual(Result.succeed(deployKey));
  expect(
    Schema.decodeUnknownResult(ManagementApi.PlatformCreateDeployKeyArgs)({
      name: "ci",
      allowedActions: deployKey.allowedActions,
    })._tag,
  ).toBe("Failure");
});

const Schemas = Schema.Struct({
  components: Schema.Struct({
    schemas: Schema.Struct({
      Base: Schema.Struct({ properties: Schema.Json }),
      Item: Schema.Json,
    }),
  }),
});
const schemas = (result: Result.Result<Schema.Json, string>) =>
  Result.flatMap(result, (json) =>
    Result.map(
      Schema.decodeUnknownResult(Schemas)(json),
      ({ components }) => components.schemas,
    ),
  );

const document: Document = {
  openapi: "3.1.0",
  info: { version: "1.0.0", license: { identifier: "MIT" } },
  paths: {
    "/item": {
      get: {
        responses: {
          "200": {
            description: "The item",
            content: { "application/json": {} },
          },
        },
      },
      post: { responses: { "204": { description: "Saved" } } },
    },
  },
  components: {
    schemas: {
      Base: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
      },
      Item: {
        description: "An item",
        allOf: [
          { $ref: "#/components/schemas/Base" },
          { type: "object", properties: { name: { type: "string" } } },
        ],
      },
    },
  },
};

it("declares only a bodiless success response as the 2XX range", () => {
  expect(acceptAnySuccess(document)).toEqual(
    Result.succeed({
      ...document,
      paths: {
        "/item": {
          get: document.paths["/item"]?.get,
          post: { responses: { "2XX": { description: "Saved" } } },
        },
      },
    }),
  );
  const ambiguous: Document = {
    ...document,
    paths: {
      "/item": {
        post: {
          responses: {
            "200": { description: "Saved" },
            "201": { description: "Created" },
          },
        },
      },
    },
  };
  expect(Result.isFailure(acceptAnySuccess(ambiguous))).toBe(true);
});

it("omits null from query parameters, which a query string can't send", () => {
  const kind = { $ref: "#/components/schemas/Kind", description: "The kind" };
  const nullable: Document = {
    ...document,
    paths: {
      "/item": {
        get: {
          parameters: [
            {
              name: "cursor",
              in: "query",
              schema: { type: ["string", "null"] },
            },
            {
              name: "kind",
              in: "query",
              schema: { oneOf: [{ type: "null" }, kind] },
            },
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: ["string", "null"] },
            },
          ],
          responses: { "200": { description: "The item" } },
        },
      },
    },
  };
  expect(omitNullQueryValues(nullable).paths["/item"]?.get?.parameters).toEqual(
    [
      { name: "cursor", in: "query", schema: { type: "string" } },
      { name: "kind", in: "query", schema: kind },
      {
        name: "id",
        in: "path",
        required: true,
        schema: { type: ["string", "null"] },
      },
    ],
  );
});

it("merges allOf parts, including referenced ones, into one object", () => {
  const merged = mergeAllOf(document).pipe(
    schemas,
    Result.map(({ Item }) => Item),
  );
  expect(merged).toEqual(
    Result.succeed({
      description: "An item",
      type: "object",
      properties: { id: { type: "string" }, name: { type: "string" } },
      required: ["id"],
    }),
  );
});

it("merges a closed allOf part, since the merged object names every field", () => {
  const item = {
    allOf: [
      { $ref: "#/components/schemas/Base" },
      {
        type: "object",
        properties: { name: { type: "string" } },
        additionalProperties: false,
      },
    ],
  };
  const merged = mergeAllOf({
    ...document,
    components: { schemas: { ...document.components.schemas, Item: item } },
  }).pipe(
    schemas,
    Result.map(({ Item }) => Item),
  );
  expect(merged).toEqual(
    Result.succeed({
      type: "object",
      properties: { id: { type: "string" }, name: { type: "string" } },
      required: ["id"],
    }),
  );
});

it.each([
  { type: "object", properties: { id: { type: "number" } } },
  { type: "object", properties: {}, additionalProperties: true },
  { type: "object", properties: {}, additionalProperties: { type: "string" } },
  { $ref: "#/components/schemas/Missing" },
])("rejects an allOf part it cannot merge: %j", (part) => {
  const item = { allOf: [{ $ref: "#/components/schemas/Base" }, part] };
  const result = mergeAllOf({
    ...document,
    components: { schemas: { ...document.components.schemas, Item: item } },
  });
  expect(Result.isFailure(result)).toBe(true);
});

it("applies an adjustment only while its value has the expected shape", () => {
  const path = "/components/schemas/Base/properties/id";
  const replace = (expected: Schema.Top) =>
    adjust(document, [{ path, expected, replacement: { type: "number" } }]);
  expect(
    Result.map(
      schemas(replace(Schema.Struct({ type: Schema.Literal("string") }))),
      ({ Base }) => Base.properties,
    ),
  ).toEqual(Result.succeed({ id: { type: "number" } }));
  expect(
    Result.isFailure(
      replace(Schema.Struct({ type: Schema.Literal("integer") })),
    ),
  ).toBe(true);
  expect(
    Result.isFailure(
      adjust(document, [
        { path: "/components/schemas/Missing", expected: Schema.Json },
      ]),
    ),
  ).toBe(true);
});

it("adds a value expected to be absent and follows array indices", () => {
  const id = { type: "string" };
  const reference = { $ref: "#/components/schemas/Id" };
  expect(
    adjust(document, [
      {
        path: "/components/schemas/Id",
        expected: Schema.Undefined,
        replacement: id,
      },
      {
        path: "/components/schemas/Item/allOf/1/properties/name",
        expected: Schema.Struct({ type: Schema.Literal("string") }),
        replacement: reference,
      },
    ]),
  ).toEqual(
    Result.succeed({
      ...document,
      components: {
        schemas: {
          ...document.components.schemas,
          Id: id,
          Item: {
            description: "An item",
            allOf: [
              { $ref: "#/components/schemas/Base" },
              { type: "object", properties: { name: reference } },
            ],
          },
        },
      },
    }),
  );
  expect(
    Result.isFailure(
      adjust(document, [
        {
          path: "/components/schemas/Base",
          expected: Schema.Undefined,
          replacement: id,
        },
      ]),
    ),
  ).toBe(true);
  expect(
    Result.isFailure(
      adjust(document, [
        { path: "/components/schemas/Item/allOf/2", expected: Schema.Json },
      ]),
    ),
  ).toBe(true);
});

const generated = Array.join(
  [
    "export type TeamId = number",
    "export const TeamId = Schema.Number.check(Schema.isInt())",
    'export type Team = { readonly "id": TeamId }',
    'export const Team = Schema.Struct({ "id": Schema.suspend((): Schema.Codec<TeamId> => TeamId).annotate({ "description": "The team." }) })',
  ],
  "\n\n",
);

it("brands a generated ID and the references that wrap it", () => {
  expect(brand(generated, ["TeamId"])).toEqual(
    Result.succeed(
      Array.join(
        [
          "export type TeamId = typeof TeamId.Type",
          'export const TeamId = Schema.Number.check(Schema.isInt()).pipe(Schema.brand("@confect/platform/TeamId"))',
          'export type Team = { readonly "id": TeamId }',
          'export const Team = Schema.Struct({ "id": Schema.suspend((): Schema.Codec<TeamId, typeof TeamId.Encoded> => TeamId).annotate({ "description": "The team." }) })',
        ],
        "\n\n",
      ),
    ),
  );
});

it.each(["Team", "Missing"])(
  "rejects branding %s, which is not a generated number or string",
  (name) => {
    expect(Result.isFailure(brand(generated, [name]))).toBe(true);
  },
);
