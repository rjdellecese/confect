import assert from "node:assert/strict";
import process from "node:process";
import { URL } from "node:url";
import { TextDecoder } from "node:util";
import * as OpenApiGenerator from "@effect/openapi-generator/OpenApiGenerator";
import * as Bun from "bun";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Obj from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

// The commit of get-convex/convex-backend that published @convex-dev/platform 0.1.11.
const revision = "4a3f005d9bcfc402c9619d07c2c3d03bfa59ee8f";
const release = "@convex-dev/platform@0.1.11";
const root = new URL("../", import.meta.url);
const json = Schema.fromJsonString(Schema.Json);

const component = (document, ref) => {
  const match = /^#\/components\/schemas\/([A-Za-z][A-Za-z0-9]*)$/.exec(ref);
  assert(match !== null && Obj.has(document.components.schemas, match[1]), ref);
  return document.components.schemas[match[1]];
};

// The documents leave additionalProperties unspecified on objects that list
// their properties, and combine such objects with allOf. Read literally, each of
// those objects accepts any other key, which the generator types as an index
// signature. Merge each allOf and close the objects so a response type names
// exactly the documented fields; decoding still ignores fields Convex adds later.
const mergeAllOf = (document, node) => {
  if (Array.isArray(node)) {
    return Array.map(node, (item) => mergeAllOf(document, item));
  }
  if (typeof node !== "object" || node === null) {
    return node;
  }
  if (node.allOf === undefined) {
    return Obj.map(node, (value) => mergeAllOf(document, value));
  }
  const { allOf, ...rest } = node;
  const properties = {};
  const required = [];
  for (const part of allOf) {
    const object =
      part.$ref === undefined ? part : component(document, part.$ref);
    assert.equal(object.type, "object");
    assert.equal(object.additionalProperties, undefined);
    for (const [key, field] of Obj.toEntries(object.properties)) {
      assert(!Obj.has(properties, key), key);
      properties[key] = mergeAllOf(document, field);
    }
    required.push(...(object.required ?? []));
  }
  return { ...rest, type: "object", properties, required };
};

// The generator accepts any 2xx status for an operation with a JSON response,
// but only the documented status for one with no response body. Declare the
// bodiless success as the 2XX range so both kinds treat success alike.
const acceptAnySuccess = (document) => {
  for (const methods of Obj.values(document.paths)) {
    for (const operation of Obj.values(methods)) {
      const success = Array.filter(Obj.keys(operation.responses), (status) =>
        /^2\d\d$/.test(status),
      );
      assert.equal(success.length, 1);
      const { [success[0]]: response, ...rest } = operation.responses;
      if (response.content === undefined) {
        operation.responses = { ...rest, "2XX": response };
      }
    }
  }
};

// The generator calls this for every schema node.
const closeObject = (node) =>
  node.type === "object" &&
  node.properties !== undefined &&
  node.additionalProperties === undefined
    ? { ...node, additionalProperties: false }
    : node;

const apis = {
  management: {
    name: "ManagementApi",
    version: "1.0.0",
    sha256: "2ded7dd7ebcf5b68c324e11e685e32d02939cfa35889b122dcf360fa5461a320",
    prepare: (document) => {
      // A deploy key issued by a newer Convex release may report scopes this
      // document does not list. Keep the create-key input closed; only the
      // metadata read is open.
      const { PlatformDeployKeyResponse, PlatformCreateDeployKeyArgs } =
        document.components.schemas;
      const actions = PlatformDeployKeyResponse.properties.allowedActions;
      assert.deepEqual(
        actions,
        PlatformCreateDeployKeyArgs.properties.allowedActions,
      );
      assert.equal(actions.type, "array");
      assert.equal(actions.items.type, "string");
      assert(Array.contains(actions.items.enum, "deployment:deploy"));
      PlatformDeployKeyResponse.properties.allowedActions = {
        type: "array",
        items: { type: "string" },
      };
    },
  },
  deployment: {
    name: "DeploymentApi",
    version: "1.0.0",
    sha256: "2f6ab217f52cdb21c4ce4d086f52c0a317a88028af3ad31c467c31b4106c6fe6",
    prepare: (document) => {
      // A selection maps component, table, and column names to a choice beside
      // a fixed _other key. Effect index signatures also apply to declared keys,
      // so the generator rejects that shape. internal/Selection.ts validates and
      // converts selections; here they are JSON objects.
      const schemas = document.components.schemas;
      for (const name of [
        "Selection",
        "ComponentSelection",
        "TableSelection",
      ]) {
        const text = Result.getOrThrow(
          Schema.encodeResult(json)(schemas[name]),
        );
        assert.match(text, /"required":\["_other"\]/, name);
        assert.match(text, /"additionalProperties":\{"\$ref"/, name);
      }
      const { description } = schemas.Selection;
      schemas.Selection = {
        type: "object",
        additionalProperties: {},
        description,
      };
      delete schemas.ComponentSelection;
      delete schemas.TableSelection;
      delete schemas.ColumnSelection;
    },
  },
  "log-stream": {
    name: "LogStreamApi",
    version: "2.0.0",
    sha256: "5fb2ee8a416168883703bc3641c4e501d75a8f87e62286e86577b3c195411f76",
    // This document describes event payloads and has no operations, which
    // leaves the generated client's helpers unused.
    includeSchemas: ["LogStreamEvent"],
    unchecked: true,
    prepare: () => {},
  },
};

const generate = (
  api,
  { name, version, includeSchemas, unchecked, prepare },
  document,
) =>
  Effect.gen(function* () {
    assert.equal(document.openapi, "3.1.0");
    assert.equal(document.info.version, version);
    prepare(document);
    acceptAnySuccess(document);
    const generator = yield* OpenApiGenerator.OpenApiGenerator;
    const warnings = [];
    const source = yield* generator.generate(mergeAllOf(document, document), {
      name,
      format: "httpclient",
      includeSchemas,
      onEnter: closeObject,
      onWarning: (warning) => warnings.push(warning),
    });
    assert.deepEqual(warnings, []);
    return `// Generated by bun scripts/platformApis.mjs (pass --check to verify). Do not edit.
// Derived from ${api}-openapi.json (OpenAPI document v${document.info.version}) at
// get-convex/convex-backend@${revision}, the ${release} release.
// Source: Convex, Inc.; specification license: ${document.info.license.identifier}.
${api === "management" ? "" : "// License terms: https://fsl.software/FSL-1.1-Apache-2.0.txt\n"}${unchecked === true ? "// @ts-nocheck\n" : ""}
${String.replaceAll(/ +$/gm, "")(source)}`;
  });

assert(
  process.argv.length === 2 ||
    (process.argv.length === 3 && process.argv[2] === "--check"),
  "Usage: bun scripts/platformApis.mjs [--check]",
);
await Effect.runPromise(
  Effect.forEach(
    Obj.toEntries(apis),
    ([api, options]) =>
      Effect.gen(function* () {
        const response = yield* HttpClient.get(
          `https://raw.githubusercontent.com/get-convex/convex-backend/${revision}/npm-packages/@convex-dev/platform/${api}-openapi.json`,
        ).pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
        const source = yield* response.arrayBuffer;
        assert.equal(
          new Bun.CryptoHasher("sha256").update(source).digest("hex"),
          options.sha256,
          `Unexpected ${api} document at ${revision}`,
        );
        const document = Result.getOrThrow(
          Schema.decodeResult(json)(new TextDecoder().decode(source)),
        );
        const file = Bun.file(
          new URL(
            `packages/platform/src/internal/_generated/${options.name}.ts`,
            root,
          ),
        );
        const generated = yield* generate(api, options, document);
        if (process.argv[2] === "--check") {
          const existing = yield* Effect.promise(() => file.text());
          assert.equal(existing, generated, `Regenerate ${file.name}`);
        } else {
          yield* Effect.promise(() => Bun.write(file, generated));
        }
      }),
    { concurrency: "unbounded" },
  ).pipe(
    Effect.provide([
      OpenApiGenerator.layerTransformerSchema,
      FetchHttpClient.layer,
    ]),
  ),
);
