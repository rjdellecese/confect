import { expect, it } from "@effect/vitest";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as DeploymentApi from "../packages/platform/src/internal/_generated/DeploymentApi.js";
import * as ManagementApi from "../packages/platform/src/internal/_generated/ManagementApi.js";
import { acceptAnySuccess, adjust, mergeAllOf } from "./platformApis";
import type { Document } from "./platformApis";

const s3 = {
  logStreamType: "s3Export",
  id: "mirror",
  status: { type: "active" },
  bucket: "exports",
  region: "us-east-1",
  accessKeyId: "example",
  prefix: null,
  period: "daily",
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
  { period: null },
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

it("merges allOf parts, including referenced ones, into one object", () => {
  const merged = Result.map(schemas(mergeAllOf(document)), ({ Item }) => Item);
  expect(merged).toEqual(
    Result.succeed({
      description: "An item",
      type: "object",
      properties: { id: { type: "string" }, name: { type: "string" } },
      required: ["id"],
    }),
  );
});

it.each([
  { type: "object", properties: { id: { type: "number" } } },
  { type: "object", properties: {}, additionalProperties: false },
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
