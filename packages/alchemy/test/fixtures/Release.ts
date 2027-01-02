import { Artifact } from "@confect/bundle";
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { WebCrypto } from "effect/crypto";
import * as Hex from "effect/encoding/Hex";
import { vi } from "vitest";

const Json = Schema.fromJsonString(Schema.Unknown);
export const artifact = Effect.fnUntraced(function* (revision: number) {
  const contents: Artifact.EncodedContents = {
    version: 1,
    options: {
      functionsDirectory: "convex",
      convexVersion: "1.51.2",
      nodeVersion: null,
      nodeDefaultMemoryMb: null,
      externalPackages: [],
    },
    definition: {
      path: "convex.config.js",
      source: `export default "sensitive-source-${revision}";\n//# sourceMappingURL=convex.config.js.map\n`,
      sourceMap:
        '{"version":3,"sources":["sensitive-map.ts"],"mappings":"AAAA","names":[]}',
      dependencies: [],
      mounts: [],
    },
    modules: [
      {
        path: "schema.js",
        source: "export default {};\n//# sourceMappingURL=schema.js.map\n",
        sourceMap:
          '{"version":3,"sources":["sensitive-schema.ts"],"mappings":"AAAA","names":[]}',
        runtime: "Convex",
        role: "schema",
        staticImports: [],
        dynamicImports: [],
      },
    ],
    components: [],
  };
  const crypto = yield* WebCrypto.WebCrypto;
  const text = yield* Schema.encodeEffect(Json)(contents);
  const checksum = yield* Effect.promise(() =>
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
  );
  const digest = Hex.encode(new Uint8Array(checksum));
  const artifactText = yield* Schema.encodeEffect(Json)({ digest, contents });
  return yield* Artifact.decode(new TextEncoder().encode(artifactText));
});

export const withCopiedDigest = (build: Artifact.Artifact, digest: string) =>
  new Proxy(build, {
    get: (original, key) => {
      if (key === "digest") {
        return digest;
      }
      return key === "contents" ? original.contents : original.contents.version;
    },
  });

export const push = (confirmation?: Response) =>
  vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(
      Response.json({
        environmentVariables: {},
        externalDepsId: null,
        componentDefinitionPackages: { "": {} },
        appAuth: [],
        analysis: {
          "": {
            functions: {},
            udfConfig: { serverVersion: "1.51.2" },
            schema: {},
          },
        },
        app: { definitionPath: "", componentPath: "", childComponents: {} },
        schemaChange: { allocatedComponentIds: {}, schemaIds: { "": "id" } },
      }),
    )
    .mockResolvedValueOnce(Response.json({ type: "complete" }))
    .mockResolvedValueOnce(
      confirmation ??
        Response.json({
          authDiff: { added: [], removed: [] },
          definitionDiffs: { "": {} },
          componentDiffs: {
            "": {
              diffType: { type: "modify" },
              moduleDiff: { added: [], removed: [] },
              udfConfigDiff: null,
              cronDiff: { added: [], deleted: [], updated: [] },
              indexDiff: { added_indexes: [], removed_indexes: [] },
              schemaDiff: null,
            },
          },
        }),
    );

export const expectPrivate = (text: string) => {
  expect(
    /synthetic-private|sensitive-|__redacted__|adminKey|sourceMap|"artifact"|"release"/u.test(
      text,
    ),
  ).toBe(false);
};
