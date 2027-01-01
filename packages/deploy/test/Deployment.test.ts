import { Artifact } from "@confect/bundle";
import { Deployment } from "@confect/deploy";
import { expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { WebCrypto } from "effect/crypto";
import * as Hex from "effect/encoding/Hex";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vitest";

const target = {
  url: "http://127.0.0.1:3210",
  adminKey: Redacted.make("synthetic-private-key"),
};
const file = <Name extends string>(path: Name, code: string) => ({
  path,
  source: `${code}\n//# sourceMappingURL=${path}.map\n`,
  sourceMap:
    '{"version":3,"sources":["private-source.ts"],"mappings":"AAAA","names":[]}',
});
const contents: Artifact.EncodedContents = {
  version: 1,
  options: {
    functionsDirectory: "backend/functions",
    convexVersion: "1.51.2",
    nodeVersion: null,
    nodeDefaultMemoryMb: null,
    externalPackages: [],
  },
  definition: {
    ...file("convex.config.js", "export default {};"),
    dependencies: [],
    mounts: [],
  },
  modules: [
    {
      ...file("schema.js", 'export default "private-literal";'),
      runtime: "Convex",
      role: "schema",
      staticImports: [],
      dynamicImports: [],
    },
  ],
  components: [],
};
const mountedContents = (name: string): Artifact.EncodedContents => {
  const definitionPath = "local/cache";
  return {
    ...contents,
    definition: {
      ...file(
        "convex.config.js",
        'import cache from "./_componentDeps/bG9jYWwvY2FjaGU"; export default cache;',
      ),
      dependencies: [definitionPath],
      mounts: [{ name, definitionPath }],
    },
    components: [
      { definitionPath, definition: contents.definition, modules: [] },
    ],
  };
};
const Json = Schema.fromJsonString(Schema.Unknown);
const utf8 = (text: string) => new TextEncoder().encode(text);
const encodeArtifact = Effect.fnUntraced(function* (
  payload: Artifact.EncodedContents = contents,
) {
  const crypto = yield* WebCrypto.WebCrypto;
  const encoded = yield* Schema.encodeEffect(Json)(payload);
  const checksum = yield* Effect.promise(() =>
    crypto.subtle.digest("SHA-256", utf8(encoded)),
  );
  const digest = Hex.encode(new Uint8Array(checksum));
  return yield* Schema.encodeEffect(Json)({ digest, contents: payload });
});
const checkedArtifact = (payload: Artifact.EncodedContents = contents) =>
  encodeArtifact(payload).pipe(
    Effect.map(utf8),
    Effect.flatMap(Artifact.decode),
  );

const indexDiff = {
  added_indexes: [
    { name: "notes.by_text", type: "database", fields: ["text"] },
  ],
  removed_indexes: [],
};
const schemaChange = {
  allocatedComponentIds: {},
  schemaIds: { "": "schema-id" },
  indexDiffs: { "": indexDiff },
  extra: { opaque: true },
};
const analysis = {
  functions: {},
  udfConfig: { serverVersion: contents.options.convexVersion },
  schema: {},
};
const provider = {
  applicationID: "private-application",
  domain: "https://auth.invalid",
  extra: "opaque",
};
const started = {
  environmentVariables: { TOKEN: "private-variable" },
  externalDepsId: null,
  componentDefinitionPackages: { "": {} },
  appAuth: [],
  analysis: { "": analysis },
  app: { definitionPath: "", componentPath: "", childComponents: {} },
  schemaChange,
  extra: { opaque: [1, 2] },
};
const finished = {
  authDiff: { added: [], removed: [] },
  definitionDiffs: { "": {} },
  componentDiffs: {
    "": {
      diffType: { type: "modify" },
      moduleDiff: { added: [], removed: [] },
      udfConfigDiff: null,
      cronDiff: { added: [], updated: [], deleted: [] },
      indexDiff,
      schemaDiff: null,
    },
  },
};
const complete = { type: "complete" };
const pending = {
  schemaValidationComplete: false,
  indexesComplete: 0,
  indexesTotal: 1,
};
const waiting = { type: "inProgress", components: { "": pending } };
const schemaRace = () =>
  Response.json({ code: "RaceDetected", message: "private" }, { status: 409 });
const requestUrl = (operation: string) =>
  `${target.url}/api/deploy2/${operation}`;
const start = requestUrl("start_push");
const wait = requestUrl("wait_for_schema");
const finish = requestUrl("finish_push");
const evaluate = requestUrl("evaluate_push");

const script = (
  ...responses: ReadonlyArray<Response | (() => Promise<Response>)>
) => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  return fetch.mockImplementation((): Promise<Response> => {
    const response = responses[fetch.mock.calls.length - 1];
    return typeof response === "function"
      ? response()
      : Promise.resolve(response);
  });
};
const signalRequest =
  (
    received: Deferred.Deferred<void>,
    response?: Response | Promise<Response>,
  ) =>
  () => {
    Deferred.doneUnsafe(received, Effect.void);
    return response === undefined
      ? Promise.withResolvers<Response>().promise
      : Promise.resolve(response);
  };
const requests = (fetch: ReturnType<typeof script>) =>
  Array.map(fetch.mock.calls, ([url]) => globalThis.String(url));
const body = (fetch: ReturnType<typeof script>, index: number) => {
  const request = fetch.mock.calls[index]?.[1];
  expect(request?.redirect).toBe("error");
  const bytes = request?.body;
  if (!Schema.is(Schema.Uint8Array)(bytes)) {
    return undefined;
  }
  return Result.getOrUndefined(
    Schema.decodeResult(Json)(new TextDecoder().decode(bytes)),
  );
};
const provide =
  (fetch: typeof globalThis.fetch, deployment = target) =>
  <A, E>(operation: Effect.Effect<A, E, Deployment.Target>) =>
    operation.pipe(
      Effect.provideService(Deployment.Target, deployment),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
    );

it.effect(
  "rejects changed artifacts and unsafe targets before any request",
  () =>
    Effect.gen(function* () {
      const text = yield* encodeArtifact();
      const missingSchema = yield* encodeArtifact({ ...contents, modules: [] });
      const artifact = yield* Artifact.decode(utf8(text));
      const copiedMarker = new Proxy(artifact, {
        get: (original, key) => {
          if (key === "digest") {
            return String.repeat("0", 64);
          }
          return key === "contents"
            ? original.contents
            : original.contents.version;
        },
      });
      const fetch = script();
      for (const operation of [Deployment.evaluate, Deployment.push]) {
        const deploySaved = (saved: Uint8Array) =>
          Artifact.decode(saved).pipe(
            Effect.flatMap((checked) => operation(checked)),
            provide(fetch),
            Effect.flip,
          );
        const malformed = yield* deploySaved(Uint8Array.of(0xff));
        expect(Artifact.InvalidArtifactError.is(malformed)).toBe(true);
        const mismatch = yield* deploySaved(
          utf8(String.replace(text, "private-literal", "edited")),
        );
        expect(Artifact.DigestMismatchError.is(mismatch)).toBe(true);
        const invalid = yield* deploySaved(utf8(missingSchema));
        expect(Artifact.InvalidArtifactError.is(invalid)).toBe(true);
        const unsupported = yield* deploySaved(
          utf8(String.replace(text, '"version":1', '"version":2')),
        );
        expect(Artifact.UnsupportedVersionError.is(unsupported)).toBe(true);
        const unchecked = yield* operation(structuredClone(artifact)).pipe(
          provide(fetch),
          Effect.flip,
        );
        expect(Artifact.InvalidArtifactError.is(unchecked)).toBe(true);
        const inconsistent = yield* operation(copiedMarker).pipe(
          provide(fetch),
          Effect.flip,
        );
        expect(Artifact.DigestMismatchError.is(inconsistent)).toBe(true);
        for (const url of [
          "",
          "http://example.com",
          "https://secret@example.com",
          "https://example.com/path",
          "https://example.com?secret",
          "https://example.com#private",
          "file:///tmp",
        ]) {
          const failure = yield* operation(artifact).pipe(
            provide(fetch, { ...target, url }),
            Effect.flip,
          );
          expect(Deployment.InvalidTargetError.is(failure)).toBe(true);
        }
        const failure = yield* operation(artifact).pipe(
          provide(fetch, { ...target, adminKey: Redacted.make(" ") }),
          Effect.flip,
        );
        expect(Deployment.InvalidTargetError.is(failure)).toBe(true);
      }
      expect(fetch).not.toHaveBeenCalled();
    }),
);

it.effect(
  "uploads for evaluation only, without sending unset settings or local metadata",
  () =>
    Effect.gen(function* () {
      const artifact = yield* checkedArtifact();
      const fetch = script(Response.json({ schemaChange }));
      const prediction = yield* Deployment.evaluate(artifact).pipe(
        provide(fetch),
      );
      expect(prediction).toEqual({
        digest: artifact.digest,
        indexChanges: { added: 1, removed: 0 },
      });
      expect(requests(fetch)).toEqual([evaluate]);
      const request = body(fetch, 0);
      expect(request).toMatchObject({
        functions: "backend/functions/",
        appDefinition: {
          udfServerVersion: "1.51.2",
          schema: { environment: "isolate", path: "schema.js" },
          changedModules: [],
        },
      });
      expect(request).not.toHaveProperty("nodeVersion");
      expect(request).not.toHaveProperty("nodeDefaultMemoryMb");
    }),
);

it.effect(
  "sends Node settings and only exact names and versions for all pins",
  () =>
    Effect.gen(function* () {
      const artifact = yield* checkedArtifact({
        ...contents,
        options: {
          ...contents.options,
          nodeVersion: "24",
          nodeDefaultMemoryMb: 2048,
          externalPackages: [
            {
              name: "dep",
              version: "1.0.0",
              imported: true,
              dependencies: ["peer"],
            },
            {
              name: "peer",
              version: "2.0.0",
              imported: false,
              dependencies: [],
            },
          ],
        },
        modules: [
          {
            ...file("action.js", '"use node"; import "dep";'),
            runtime: "Node",
            role: "functions",
            staticImports: [],
            dynamicImports: [],
            externalPackages: ["dep"],
          },
          ...contents.modules,
        ],
      });
      const fetch = script(Response.json({ schemaChange }));
      yield* Deployment.evaluate(artifact).pipe(provide(fetch));
      const request = body(fetch, 0);
      expect(request).toMatchObject({
        nodeVersion: "24",
        nodeDefaultMemoryMb: 2048,
        appDefinition: {
          changedModules: [{ environment: "node", path: "action.js" }],
        },
      });
      expect(request).toHaveProperty("nodeDependencies", [
        { name: "dep", version: "1.0.0" },
        { name: "peer", version: "2.0.0" },
      ]);
      const staged = {
        ...started,
        analysis: { "": { ...analysis, functions: { "action.js": {} } } },
      };
      for (const externalDepsId of [null, ""]) {
        const missing = script(
          Response.json({ ...staged, externalDepsId }),
          Response.json(complete),
          Response.json(finished),
        );
        const failure = yield* Deployment.push(artifact).pipe(
          provide(missing),
          Effect.flip,
        );
        expect(failure).toMatchObject({
          _tag: "InvalidResponseError",
          stage: "start",
        });
        expect(requests(missing)).toEqual([start]);
      }
      const withPins = { ...staged, externalDepsId: "opaque-id" };
      const valid = script(
        Response.json(withPins),
        Response.json(complete),
        Response.json(finished),
      );
      yield* Deployment.push(artifact).pipe(provide(valid));
      expect(body(valid, 2)).toHaveProperty("startPush", withPins);
    }),
);

it.effect(
  "polls with the original schema change and commits the entire opaque start response",
  () =>
    Effect.gen(function* () {
      const artifact = yield* checkedArtifact({
        ...contents,
        modules: [
          {
            ...file(
              "auth.config.js",
              'export default { providers: [{ applicationID: "private-application", domain: "https://auth.invalid" }] };',
            ),
            runtime: "Convex",
            role: "auth",
            staticImports: [],
            dynamicImports: [],
          },
          ...contents.modules,
        ],
      });
      const withAuth = {
        ...started,
        appAuth: [provider],
        analysis: { "": { ...analysis, functions: { "auth.config.js": {} } } },
        environmentVariables: {
          ...started.environmentVariables,
          constructor: "opaque",
        },
        extra: { ...started.extra, label: "__proto__" },
      };
      const received = yield* Deferred.make<void>();
      const fetch = script(
        Response.json(withAuth),
        signalRequest(received, Response.json(waiting)),
        Response.json(complete),
        Response.json(finished),
      );
      const fiber = yield* Deployment.push(artifact).pipe(
        provide(fetch),
        Effect.forkChild,
      );
      yield* Deferred.await(received);
      yield* TestClock.adjust("1 second");
      const commit = yield* Fiber.join(fiber);
      expect(commit).toEqual({ digest: artifact.digest });
      expect(requests(fetch)).toEqual([start, wait, wait, finish]);
      expect(body(fetch, 1)).toHaveProperty("schemaChange", schemaChange);
      expect(body(fetch, 2)).toHaveProperty("schemaChange", schemaChange);
      expect(body(fetch, 3)).toHaveProperty("startPush", withAuth);
    }),
);

it.effect(
  "stops before polling when staging adds unrequested auth providers or packages",
  () =>
    Effect.gen(function* () {
      const artifact = yield* checkedArtifact();
      for (const staged of [
        { ...started, appAuth: [provider] },
        { ...started, externalDepsId: "unrequested" },
      ]) {
        const fetch = script(
          Response.json(staged),
          Response.json(complete),
          Response.json(finished),
        );
        const failure = yield* Deployment.push(artifact).pipe(
          provide(fetch),
          Effect.flip,
        );
        expect(failure).toMatchObject({
          _tag: "InvalidResponseError",
          stage: "start",
        });
        expect(requests(fetch)).toEqual([start]);
      }
    }),
);

it.effect(
  "rejects a staging variable the SDK would lose before a false race",
  () =>
    Effect.gen(function* () {
      const artifact = yield* checkedArtifact();
      const fetch = script(
        Response.json({
          ...started,
          environmentVariables: {
            ...started.environmentVariables,
            ["__proto__"]: "private-timestamp",
          },
        }),
        Response.json(complete),
        Response.json(
          { code: "RaceDetected", message: "private" },
          { status: 400 },
        ),
      );
      const failure = yield* Deployment.push(artifact).pipe(
        provide(fetch),
        Effect.flip,
      );
      expect(failure).toMatchObject({
        _tag: "InvalidResponseError",
        stage: "start",
      });
      expect(requests(fetch)).toEqual([start]);
      const serialized = yield* Schema.encodeEffect(Json)(failure);
      expect(`${failure.message} ${serialized}`).not.toContain("private");
    }),
);

it.effect(
  "doesn't finish after a failed, mismatched or unrecognized response",
  () =>
    Effect.gen(function* () {
      const artifact = yield* checkedArtifact();
      for (const [responses, tag] of [
        [
          [{ ...started, analysis: { unexpected: analysis } }],
          "InvalidResponseError",
        ],
        [
          [{ ...started, app: { ...started.app, componentPath: "different" } }],
          "InvalidResponseError",
        ],
        [
          [{ ...started, schemaChange: { ...schemaChange, schemaIds: {} } }],
          "InvalidResponseError",
        ],
        [[started, { type: "unknown" }], "InvalidResponseError"],
        [
          [
            started,
            {
              type: "failed",
              componentPath: "",
              tableName: null,
              error: "private-data",
            },
          ],
          "SchemaValidationError",
        ],
      ] as const) {
        const fetch = script(
          ...Array.map(responses, (response) => Response.json(response)),
        );
        const failure = yield* Deployment.push(artifact).pipe(
          provide(fetch),
          Effect.flip,
        );
        expect(failure._tag).toBe(tag);
        const serialized = yield* Schema.encodeEffect(Json)(failure);
        expect(serialized).not.toContain("private");
        expect(requests(fetch)).toEqual(
          responses.length === 1 ? [start] : [start, wait],
        );
      }
      const fetch = script(
        Response.json({
          schemaChange: { ...schemaChange, schemaIds: { other: null } },
        }),
      );
      const failure = yield* Deployment.evaluate(artifact).pipe(
        provide(fetch),
        Effect.flip,
      );
      expect(Deployment.InvalidResponseError.is(failure)).toBe(true);
    }),
);

it.effect("rejects unsupported mount names before uploading the artifact", () =>
  Effect.gen(function* () {
    const direct = mountedContents("__proto__");
    const nested = {
      ...contents,
      definition: {
        ...file(
          "convex.config.js",
          'import outer from "./_componentDeps/bG9jYWwvb3V0ZXI"; export default outer;',
        ),
        dependencies: ["local/outer"],
        mounts: [{ name: "outer", definitionPath: "local/outer" }],
      },
      components: [
        ...direct.components,
        {
          definitionPath: "local/outer",
          definition: direct.definition,
          modules: [],
        },
      ],
    };
    const fetch = script();
    for (const project of [direct, nested]) {
      const artifact = yield* checkedArtifact(project);
      for (const operation of [Deployment.evaluate, Deployment.push]) {
        const failure = yield* operation(artifact).pipe(
          provide(fetch),
          Effect.flip,
        );
        expect(failure).toMatchObject({
          _tag: "UnsupportedMountNameError",
          mountName: "__proto__",
        });
      }
    }
    expect(fetch).not.toHaveBeenCalled();
  }),
);

it.effect(
  "preserves a constructor mount in the schema poll and commit bodies",
  () =>
    Effect.gen(function* () {
      const artifact = yield* checkedArtifact(mountedContents("constructor"));
      const child = {
        definitionPath: "local/cache",
        componentPath: "constructor",
        childComponents: {},
      };
      const schemaIds = { ...schemaChange.schemaIds, constructor: null };
      const fetch = script(
        Response.json({
          ...started,
          componentDefinitionPackages: { "": {}, "local/cache": {} },
          analysis: {
            "": analysis,
            "local/cache": { ...analysis, schema: null },
          },
          app: { ...started.app, childComponents: { constructor: child } },
          schemaChange: { ...schemaChange, schemaIds },
        }),
        Response.json(complete),
        Response.json({
          ...finished,
          definitionDiffs: { "": {}, "local/cache": {} },
          componentDiffs: {
            ...finished.componentDiffs,
            constructor: {
              ...finished.componentDiffs[""],
              schemaDiff: { previous_schema: "{}", next_schema: null },
            },
          },
        }),
      );
      yield* Deployment.push(artifact).pipe(provide(fetch));
      expect(body(fetch, 1)).toHaveProperty(
        "schemaChange.schemaIds",
        schemaIds,
      );
      expect(body(fetch, 2)).toHaveProperty("startPush.app.childComponents", {
        constructor: child,
      });
    }),
);

it.effect(
  "requires schema IDs exactly where the submitted components have schemas",
  () =>
    Effect.gen(function* () {
      const artifact = yield* checkedArtifact();
      const missing = { ...schemaChange, schemaIds: { "": null } };
      const fetch = script(
        Response.json({ ...started, schemaChange: missing }),
        Response.json(complete),
        Response.json(finished),
      );
      const missingSchema = yield* Deployment.push(artifact).pipe(
        provide(fetch),
        Effect.flip,
      );
      expect(missingSchema).toMatchObject({
        _tag: "InvalidResponseError",
        stage: "start",
      });
      expect(requests(fetch)).toEqual([start]);
      const mountedArtifact = yield* checkedArtifact(mountedContents("cache"));
      const schemaIds = { ...schemaChange.schemaIds, cache: null };
      const valid = script(
        Response.json({ schemaChange: { ...schemaChange, schemaIds } }),
      );
      yield* Deployment.evaluate(mountedArtifact).pipe(provide(valid));
      const extra = script(
        Response.json({
          schemaChange: {
            ...schemaChange,
            schemaIds: { ...schemaIds, cache: "wrong" },
          },
        }),
      );
      const failure = yield* Deployment.evaluate(mountedArtifact).pipe(
        provide(extra),
        Effect.flip,
      );
      expect(Deployment.InvalidResponseError.is(failure)).toBe(true);
    }),
);

it.effect(
  "rejects receipts that remove submitted modules or add unrelated ones but permits unchanged modules and unmounts",
  () =>
    Effect.gen(function* () {
      const artifact = yield* checkedArtifact({
        ...contents,
        modules: [
          {
            ...file("notes.js", "export const notes = 1;"),
            runtime: "Convex",
            role: "functions",
            staticImports: [],
            dynamicImports: [],
          },
          ...contents.modules,
        ],
      });
      const staged = {
        ...started,
        analysis: { "": { ...analysis, functions: { "notes.js": {} } } },
      };
      const confirmation = (
        added: ReadonlyArray<string>,
        removed: ReadonlyArray<string>,
      ) =>
        script(
          Response.json(staged),
          Response.json(complete),
          Response.json({
            ...finished,
            componentDiffs: {
              "": {
                ...finished.componentDiffs[""],
                moduleDiff: { added, removed },
              },
              old: {
                ...finished.componentDiffs[""],
                diffType: { type: "unmount" },
                moduleDiff: { added: [], removed: ["notes.js"] },
              },
            },
          }),
        );
      const unchanged = confirmation([], ["deleted.js"]);
      const commit = yield* Deployment.push(artifact).pipe(provide(unchanged));
      expect(commit.digest).toBe(artifact.digest);
      for (const fetch of [
        confirmation([], ["notes.js"]),
        confirmation([], ["schema.js"]),
        confirmation([], ["convex.config.js"]),
        confirmation(["unrelated.js"], []),
      ]) {
        const failure = yield* Deployment.push(artifact).pipe(
          provide(fetch),
          Effect.flip,
        );
        expect(failure).toMatchObject({
          _tag: "UnknownCommitOutcomeError",
          digest: artifact.digest,
        });
        expect(requests(fetch)).toEqual([start, wait, finish]);
      }
    }),
);

it.effect(
  "rejects contradictory runtime versions and schema presence before polling",
  () =>
    Effect.gen(function* () {
      const artifact = yield* checkedArtifact();
      for (const mismatched of [
        { ...analysis, udfConfig: { serverVersion: "1.48.0" } },
        { ...analysis, schema: null },
      ]) {
        const fetch = script(
          Response.json({ ...started, analysis: { "": mismatched } }),
          Response.json(complete),
          Response.json(finished),
        );
        const failure = yield* Deployment.push(artifact).pipe(
          provide(fetch),
          Effect.flip,
        );
        expect(failure).toMatchObject({
          _tag: "InvalidResponseError",
          stage: "start",
        });
        expect(requests(fetch)).toEqual([start]);
      }
    }),
);

it.effect(
  "reports contradictory version and schema changes as unknown without replay",
  () =>
    Effect.gen(function* () {
      const artifact = yield* checkedArtifact();
      const previousVersion = "1.47.0";
      const confirmation = (nextVersion: string, nextSchema: string | null) =>
        script(
          Response.json(started),
          Response.json(complete),
          Response.json({
            ...finished,
            componentDiffs: {
              "": {
                ...finished.componentDiffs[""],
                udfConfigDiff: {
                  previous_version: previousVersion,
                  next_version: nextVersion,
                },
                schemaDiff: { previous_schema: "{}", next_schema: nextSchema },
              },
            },
          }),
        );
      const version = contents.options.convexVersion;
      const schema = '{"tables":[]}';
      const valid = confirmation(version, schema);
      const receipt = yield* Deployment.push(artifact).pipe(provide(valid));
      expect(receipt.digest).toBe(artifact.digest);
      for (const fetch of [
        confirmation("1.48.0", schema),
        confirmation(version, null),
      ]) {
        const failure = yield* Deployment.push(artifact).pipe(
          provide(fetch),
          Effect.flip,
        );
        expect(failure).toMatchObject({
          _tag: "UnknownCommitOutcomeError",
          digest: artifact.digest,
        });
        expect(requests(fetch)).toEqual([start, wait, finish]);
      }
    }),
);

it.effect(
  "only restages a schema 409 for an explicit race and never more than once",
  () =>
    Effect.gen(function* () {
      const artifact = yield* checkedArtifact();
      const fetch = script(
        Response.json(started),
        schemaRace(),
        Response.json(started),
        Response.json(complete),
        Response.json(finished),
      );
      yield* Deployment.push(artifact).pipe(provide(fetch));
      expect(requests(fetch)).toEqual([start, wait, start, wait, finish]);
      const repeated = script(
        Response.json(started),
        schemaRace(),
        Response.json(started),
        schemaRace(),
      );
      const exhausted = yield* Deployment.push(artifact).pipe(
        provide(repeated),
        Effect.flip,
      );
      expect(exhausted).toMatchObject({
        _tag: "InvalidatedError",
        stage: "schema",
      });
      expect(requests(repeated)).toEqual([start, wait, start, wait]);
      for (const [code, status] of [
        ["other", 409],
        ["RaceDetected", 400],
        ["RaceDetected", 502],
      ] as const) {
        const rejected = script(
          Response.json(started),
          Response.json({ code, message: "private" }, { status }),
        );
        const failure = yield* Deployment.push(artifact).pipe(
          provide(rejected),
          Effect.flip,
        );
        expect(failure).toMatchObject({
          _tag: "RequestRejectedError",
          stage: "schema",
          status,
        });
        expect(requests(rejected)).toEqual([start, wait]);
      }
    }),
);

it.effect(
  "rejects missing and foreign schema paths before attributing a failure or polling again",
  () =>
    Effect.gen(function* () {
      const artifact = yield* checkedArtifact();
      for (const status of [
        {
          type: "failed",
          error: "private",
          tableName: null,
          componentPath: "other",
        },
        { type: "failed", error: "private", tableName: null },
        { type: "inProgress" },
        { type: "inProgress", components: {} },
        { type: "inProgress", components: { "": {} } },
        { type: "inProgress", components: { other: pending } },
        { type: "inProgress", components: { "": pending, other: pending } },
      ]) {
        const fetch = script(
          Response.json(started),
          Response.json(status),
          Response.json(complete),
          Response.json(finished),
        );
        const failure = yield* Deployment.push(artifact).pipe(
          provide(fetch),
          Effect.flip,
        );
        expect(failure).toMatchObject({
          _tag: "InvalidResponseError",
          stage: "schema",
        });
        expect(requests(fetch)).toEqual([start, wait]);
      }
    }),
);

it.effect(
  "restarts once with fresh staging only on confirmed invalidation",
  () =>
    Effect.gen(function* () {
      const artifact = yield* checkedArtifact();
      for (const [code, status] of [
        ["RaceDetected", 409],
        ["RaceDetected", 400],
        ["SchemaAlreadyOverwritten", 400],
      ] as const) {
        const second = { ...started, extra: { opaque: [3] } };
        const fetch = script(
          Response.json(started),
          Response.json(complete),
          Response.json({ code, message: "private" }, { status }),
          Response.json(second),
          Response.json(complete),
          Response.json(finished),
        );
        yield* Deployment.push(artifact).pipe(provide(fetch));
        expect(requests(fetch)).toEqual([
          start,
          wait,
          finish,
          start,
          wait,
          finish,
        ]);
        expect(body(fetch, 5)).toHaveProperty("startPush", second);
      }
      const race = { type: "raceDetected" };
      const fetch = script(
        Response.json(started),
        Response.json(race),
        Response.json(started),
        Response.json(race),
      );
      const failure = yield* Deployment.push(artifact).pipe(
        provide(fetch),
        Effect.flip,
      );
      expect(Deployment.InvalidatedError.is(failure)).toBe(true);
      expect(requests(fetch)).toEqual([start, wait, start, wait]);
    }),
);

it.effect("doesn't replay ambiguous commits or expose private payloads", () =>
  Effect.gen(function* () {
    const artifact = yield* checkedArtifact();
    for (const response of [
      Response.error(),
      Response.json(
        { code: "RaceDetected", message: "private-error" },
        { status: 503 },
      ),
      Response.json({ ...finished, componentDiffs: {} }),
      Response.json({ ...finished, definitionDiffs: {} }),
      Response.json({
        ...finished,
        componentDiffs: {
          "": { ...finished.componentDiffs[""], diffType: { type: "unmount" } },
        },
      }),
      Response.json({}),
      new Response("private"),
      Response.redirect("https://redirect.invalid", 307),
    ]) {
      const fetch = script(
        Response.json(started),
        Response.json(complete),
        response,
      );
      const failure = yield* Deployment.push(artifact).pipe(
        provide(fetch),
        Effect.flip,
      );
      expect(failure).toMatchObject({
        _tag: "UnknownCommitOutcomeError",
        digest: artifact.digest,
      });
      const serialized = yield* Schema.encodeEffect(Json)(failure);
      expect(serialized).not.toContain("private");
      expect(requests(fetch)).toEqual([start, wait, finish]);
    }
    const lost = script(Response.json(started), Response.json(complete), () =>
      Promise.reject(new TypeError("private")),
    );
    const failure = yield* Deployment.push(artifact).pipe(
      provide(lost),
      Effect.flip,
    );
    expect(Deployment.UnknownCommitOutcomeError.is(failure)).toBe(true);
    expect(requests(lost)).toEqual([start, wait, finish]);
    const conflict = script(
      Response.json(started),
      Response.json(complete),
      Response.json({ code: "other", message: "private" }, { status: 409 }),
    );
    const rejected = yield* Deployment.push(artifact).pipe(
      provide(conflict),
      Effect.flip,
    );
    expect(rejected).toMatchObject({
      _tag: "RequestRejectedError",
      stage: "finish",
      status: 409,
    });
    expect(requests(conflict)).toEqual([start, wait, finish]);
  }),
);

it.effect(
  "doesn't retry a generic conflict or disclose request and response data",
  () =>
    Effect.gen(function* () {
      const artifact = yield* checkedArtifact();
      for (const status of [401, 409, 413]) {
        const fetch = script(
          Response.json(
            { code: "unknown", message: "private-error" },
            { status },
          ),
        );
        const failure = yield* Deployment.push(artifact).pipe(
          provide(fetch),
          Effect.flip,
        );
        expect(failure).toMatchObject({
          _tag: "RequestRejectedError",
          status,
          stage: "start",
        });
        const serialized = yield* Schema.encodeEffect(Json)(failure);
        expect(`${failure.message} ${serialized}`).not.toContain("private");
        expect(requests(fetch)).toEqual([start]);
      }
    }),
);

it.effect("aborts a discarded response with a stalled body after headers", () =>
  Effect.gen(function* () {
    const artifact = yield* checkedArtifact();
    const response = new Response(new ReadableStream<Uint8Array>(), {
      status: 503,
    });
    const fetch = script(response);
    const failure = yield* Deployment.evaluate(artifact).pipe(
      provide(fetch),
      Effect.flip,
    );
    expect(failure).toMatchObject({
      _tag: "RequestRejectedError",
      status: 503,
    });
    expect(requests(fetch)).toEqual([evaluate]);
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  }),
);

it.effect("aborts a cancelled schema poll without committing", () =>
  Effect.gen(function* () {
    const artifact = yield* checkedArtifact();
    const received = yield* Deferred.make<void>();
    const fetch = script(Response.json(started), signalRequest(received));
    const fiber = yield* Deployment.push(artifact).pipe(
      provide(fetch),
      Effect.forkChild,
    );
    yield* Deferred.await(received);
    yield* Fiber.interrupt(fiber);
    expect(requests(fetch)).toEqual([start, wait]);
    expect(fetch.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  }),
);

it.effect("defers cancellation while a bounded commit is in flight", () =>
  Effect.gen(function* () {
    const artifact = yield* checkedArtifact();
    const received = yield* Deferred.make<void>();
    const reply = Promise.withResolvers<Response>();
    const fetch = script(
      Response.json(started),
      Response.json(complete),
      signalRequest(received, reply.promise),
    );
    const push = yield* Deployment.push(artifact).pipe(
      provide(fetch),
      Effect.forkChild,
    );
    yield* Deferred.await(received);
    const cancellation = yield* Fiber.interrupt(push).pipe(
      Effect.forkChild({ startImmediately: true }),
    );
    yield* TestClock.adjust("1 second");
    expect(fetch.mock.calls[2]?.[1]?.signal?.aborted).toBe(false);
    reply.resolve(Response.json(finished));
    yield* Fiber.join(cancellation);
    const exit = yield* Fiber.await(push);
    expect(Exit.hasInterrupts(exit)).toBe(true);
    expect(requests(fetch)).toEqual([start, wait, finish]);
  }),
);

it.effect(
  "bounds stalled requests and treats an expired commit as unknown",
  () =>
    Effect.gen(function* () {
      const artifact = yield* checkedArtifact();
      for (const prefix of [[], [started], [started, complete]]) {
        const received = yield* Deferred.make<void>();
        const fetch = script(
          ...Array.map(prefix, (response) => Response.json(response)),
          signalRequest(received),
        );
        const fiber = yield* Deployment.push(artifact).pipe(
          provide(fetch),
          Effect.flip,
          Effect.forkChild,
        );
        yield* Deferred.await(received);
        yield* TestClock.adjust("11 minutes");
        const failure = yield* Fiber.join(fiber);
        expect(failure._tag).toBe(
          prefix.length === 2 ? "UnknownCommitOutcomeError" : "TimeoutError",
        );
        expect(requests(fetch)).toEqual(
          Array.take([start, wait, finish], prefix.length + 1),
        );
      }
    }),
);
