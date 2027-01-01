import * as NodeUtil from "node:util";
import * as NodeBuffer from "node:buffer";
import { Artifact } from "@confect/bundle";
import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { WebCrypto } from "effect/crypto";
import * as Hex from "effect/encoding/Hex";

const sourceMap =
  '{"version":3,"sources":["private-source.ts"],"mappings":"AAAA","names":[]}';
const file = <FilePath extends string>(path: FilePath, code: string) => ({
  path,
  source: `${code}\n//# sourceMappingURL=${Array.lastNonEmpty(String.split(path, "/"))}.map\n`,
  sourceMap,
});
const definition = {
  ...file("convex.config.js", "export default {};"),
  dependencies: [],
  mounts: [],
};
const schema = {
  ...file("schema.js", 'export default "private-literal";'),
  runtime: "Convex",
  role: "schema",
  staticImports: [],
  dynamicImports: [],
} as const;
const contents: Artifact.Contents = {
  version: 1,
  options: {
    functionsDirectory: "convex",
    convexVersion: "1.51.2",
    nodeVersion: null,
    nodeDefaultMemoryMb: null,
    externalPackages: [],
  },
  definition,
  modules: [schema],
  components: [],
};

const Json = Schema.fromJsonString(Schema.Unknown);
const utf8 = (text: string) => new TextEncoder().encode(text);
const encode = Effect.fnUntraced(function* (payload: unknown) {
  const crypto = yield* WebCrypto.WebCrypto;
  const text = yield* Schema.encodeEffect(Json)(payload);
  const bytes = utf8(text);
  const checksum = yield* Effect.promise(() =>
    crypto.subtle.digest("SHA-256", bytes),
  );
  const digest = Hex.encode(new Uint8Array(checksum));
  return yield* Schema.encodeEffect(Json)({ digest, contents: payload });
});

it("uses bytes for storage and structured contents in memory", () => {
  expectTypeOf(Artifact.encode).toEqualTypeOf<
    (
      artifact: Artifact.Artifact,
    ) => Effect.Effect<Uint8Array, Artifact.InvalidArtifactError>
  >();
  expectTypeOf(Artifact.decode).toEqualTypeOf<
    (
      bytes: Uint8Array,
    ) => Effect.Effect<Artifact.Artifact, Artifact.DecodeError>
  >();
  expectTypeOf<
    Artifact.Artifact["contents"]
  >().toEqualTypeOf<Artifact.Contents>();
});

it.effect("round-trips v1 UTF-8 bytes from offset views and Node buffers", () =>
  Effect.gen(function* () {
    const payload = {
      ...contents,
      modules: [
        { ...schema, ...file("schema.js", 'export default "café 🌍 \uFFFD";') },
      ],
    };
    const text = yield* encode(payload);
    const padded = `!${text}!`;
    for (const input of [utf8(padded), NodeBuffer.Buffer.from(padded)]) {
      const view = input.subarray(1, -1);
      const artifact = yield* Artifact.decode(view);
      expect(artifact.contents).toEqual(payload);
      const saved = yield* Artifact.encode(artifact);
      expect(saved).toEqual(utf8(text));
      expect([...input]).toEqual([...utf8(padded)]);
    }
    const bytes = utf8(text);
    const replacement = bytes.indexOf(0xef);
    const prefix = bytes.subarray(0, replacement);
    const suffix = bytes.subarray(replacement + 3);
    for (const invalid of [[0xff], [0x80], [0xe2, 0x82]]) {
      const corrupt = new Uint8Array([...prefix, ...invalid, ...suffix]);
      expect(new TextDecoder().decode(corrupt)).toBe(text);
      const failure = yield* Effect.flip(Artifact.decode(corrupt));
      expect(Artifact.InvalidArtifactError.is(failure)).toBe(true);
      expect(failure).toMatchObject({ section: "encoding" });
    }
  }),
);

it.effect(
  "checks Node imports and the reachable closure of external pins",
  () =>
    Effect.gen(function* () {
      const action = (
        specifier: string,
        externalPackages: ReadonlyArray<string> = ["@fixture/utility"],
      ) => ({
        ...schema,
        ...file(
          "action.js",
          `"use node"; import "node:fs"; import "${specifier}";`,
        ),
        runtime: "Node",
        role: "functions",
        externalPackages,
      });
      const pin = {
        name: "@fixture/utility",
        version: "1.2.3",
        imported: true,
        dependencies: [],
      };
      const dependency = "@fixture/utility/subpath?opt";
      const options = { ...contents.options, externalPackages: [pin] };
      const payload = {
        ...contents,
        options,
        modules: [action(dependency), schema],
      };
      const encoded = yield* encode(payload);
      const decoded = yield* Artifact.decode(utf8(encoded));
      expect(decoded.contents.options.externalPackages).toEqual([pin]);
      for (const builtin of ["node:sea", "node:test/reporters", "node:ffi"]) {
        const text = yield* encode({
          ...contents,
          modules: [action(builtin, []), schema],
        });
        yield* Artifact.decode(utf8(text));
      }
      const changed = String.replace(encoded, "1.2.3", "1.2.4");
      const failure = yield* Effect.flip(Artifact.decode(utf8(changed)));
      expect(Artifact.DigestMismatchError.is(failure)).toBe(true);
      const commonJs = {
        ...action(dependency),
        ...file(
          "action.js",
          `"use node"; const r = globalThis.require; r("@fixture/utility");`,
        ),
      };
      const required = yield* encode({
        ...payload,
        modules: [commonJs, schema],
      });
      yield* Artifact.decode(utf8(required));
      const missing = yield* encode({
        ...contents,
        modules: [commonJs, schema],
      });
      const missingPin = yield* Effect.flip(Artifact.decode(utf8(missing)));
      expect(Artifact.InvalidArtifactError.is(missingPin)).toBe(true);
      for (const externalPackages of [
        [],
        [pin, pin],
        [{ ...pin, version: "~1.2.3" }],
        [{ ...pin, name: "utility" }],
        [pin, { ...pin, name: "extra", imported: false }],
        [{ ...pin, dependencies: ["missing"] }],
        [{ ...pin, imported: false, dependencies: [pin.name] }],
      ]) {
        const invalid = yield* encode({
          ...payload,
          options: { ...options, externalPackages },
        });
        const error = yield* Effect.flip(Artifact.decode(utf8(invalid)));
        expect(Artifact.InvalidArtifactError.is(error)).toBe(true);
      }
      for (const specifier of [
        "@fixture/utility/../other",
        "@fixture/utility/%2e%2e/other?query",
        "@fixture/utility/%2fabsolute",
        "@fixture/utility2",
        "/absolute",
        "bun:sqlite",
        "node:node:test",
        "node:quic",
      ]) {
        const invalid = yield* encode({
          ...payload,
          modules: [action(specifier), schema],
        });
        const error = yield* Effect.flip(Artifact.decode(utf8(invalid)));
        expect(Artifact.InvalidArtifactError.is(error)).toBe(true);
      }
    }),
);

it.effect(
  "checks each dependency against its emitted module, runtime and component",
  () =>
    Effect.gen(function* () {
      const definitionPath = "local/cache";
      const id = NodeBuffer.Buffer.from(definitionPath).toString("base64url");
      const mount = { name: "cache", definitionPath };
      const parent = {
        ...file(
          "convex.config.js",
          `import cache from "./_componentDeps/${id}"; export default cache;`,
        ),
        dependencies: [definitionPath],
        mounts: [mount],
      };
      const chunk = {
        ...schema,
        ...file("_deps/ABCDEFGH.js", "export const value = 1;"),
        role: "chunk",
      };
      const entry = {
        ...schema,
        ...file(
          "app.js",
          'import { value } from "./_deps/ABCDEFGH.js"; export const read = () => value;',
        ),
        role: "functions",
        staticImports: [chunk.path],
      };
      const child = { definitionPath, definition, modules: [chunk, entry] };
      const root = { ...contents, definition: parent, components: [child] };
      const text = yield* encode(root);
      const artifact = yield* Artifact.decode(utf8(text));
      expect(artifact.contents.components.length).toBe(1);
      const broken = [
        { definition: { ...parent, mounts: [mount, mount] } },
        { definition: { ...parent, dependencies: [], mounts: [] } },
        { definition: { ...parent, source: definition.source } },
        { components: [] },
        { components: [child, child] },
        { components: [{ ...child, definition: parent }] },
        ...Array.map(
          [
            [entry],
            [chunk],
            [entry, chunk],
            [chunk, { ...entry, staticImports: [] }],
            [
              chunk,
              { ...entry, dynamicImports: [chunk.path], staticImports: [] },
            ],
            [chunk, { ...entry, runtime: "Node" }],
            [
              {
                ...schema,
                ...file("auth.config.js", "export default {};"),
                role: "auth",
              },
            ],
          ],
          (modules) => ({ components: [{ ...child, modules }] }),
        ),
      ];
      for (const invalid of broken) {
        const encoded = yield* encode({ ...root, ...invalid });
        const error = yield* Effect.flip(Artifact.decode(utf8(encoded)));
        expect(Artifact.InvalidArtifactError.is(error)).toBe(true);
      }
    }),
);

it.effect(
  "keeps code and source maps out of diagnostics and ordinary serialization",
  () =>
    Effect.gen(function* () {
      const text = yield* encode(contents);
      const artifact = yield* Artifact.decode(utf8(text));
      const saved = yield* Artifact.encode(artifact);
      expect(saved).toEqual(utf8(text));
      const corrupt = yield* Effect.flip(Artifact.decode(utf8(`${text}---`)));
      const broken = yield* encode({
        ...contents,
        modules: [{ ...schema, source: "private-literal" }],
      });
      const malformed = yield* Effect.flip(Artifact.decode(utf8(broken)));
      for (const value of [artifact, corrupt, malformed]) {
        const serialized = yield* Schema.encodeEffect(Json)(value);
        expect(/private-/u.test(serialized)).toBe(false);
        expect(/private-/u.test(NodeUtil.inspect(value, { depth: null }))).toBe(
          false,
        );
      }
      expect(Artifact.InvalidArtifactError.is(corrupt)).toBe(true);
      expect(Artifact.InvalidArtifactError.is(malformed)).toBe(true);
    }),
);

it.effect(
  "checks version, canonical text and integrity before interpreting modules",
  () =>
    Effect.gen(function* () {
      const text = yield* encode(contents);
      const version = yield* Effect.flip(
        Artifact.decode(
          utf8(String.replace(text, '"version":1', '"version":2')),
        ),
      );
      expect(Artifact.UnsupportedVersionError.is(version)).toBe(true);
      for (const altered of [
        String.replace(text, "private-literal", "changed"),
        String.replace(text, "private-source", "changed"),
        String.replace(text, "1.51.2", "1.51.3"),
        String.replace(text, '"nodeVersion":null', '"nodeVersion":"24"'),
        String.replace(
          text,
          '"nodeDefaultMemoryMb":null',
          '"nodeDefaultMemoryMb":512',
        ),
        String.replace(
          text,
          '"functionsDirectory":"convex"',
          '"functionsDirectory":"backend"',
        ),
      ]) {
        const error = yield* Effect.flip(Artifact.decode(utf8(altered)));
        expect(Artifact.DigestMismatchError.is(error)).toBe(true);
      }
      for (const invalid of [
        "",
        "null",
        "{}",
        `\uFEFF${text}`,
        `${text}\n`,
        String.replace(text, '"version":1', '"version":1,"version":1'),
        String.replace(text, '"digest":"', '"digest":"x'),
        String.replace(
          text,
          '{"digest"',
          '{"adminKey":"private-literal","digest"',
        ),
      ]) {
        const error = yield* Effect.flip(Artifact.decode(utf8(invalid)));
        expect(Artifact.InvalidArtifactError.is(error)).toBe(true);
      }
    }),
);

it.effect(
  "rejects structurally invalid contents even with a recomputed digest",
  () =>
    Effect.gen(function* () {
      const invalidOptions = [
        { nodeVersion: "18" },
        { nodeDefaultMemoryMb: 42 },
        { convexVersion: "^1.51.2" },
        { url: "private-literal" },
        { externalPackages: [{ name: "foo", version: "^1.0.0" }] },
        { externalPackages: [{ name: "foo", version: "1.0.0" }] },
        { externalPackages: [{ name: "../foo", version: "1.0.0" }] },
      ];
      const invalidFiles = [
        { path: "../schema.js" },
        { role: "functions" },
        { runtime: "Node" },
        { source: "" },
        { sourceMap: "" },
        { sourceMap: "{}" },
        { sourceMap: String.replace(sourceMap, "AAAA", "?") },
        ...Array.map(
          ["AA", "g", "ACAA", "AAAAA", "A,D", "AAAD", "AAAA,,A", "gggggggA"],
          (mapping) => ({
            sourceMap: String.replace(sourceMap, "AAAA", mapping),
          }),
        ),
        {
          sourceMap: String.replace(
            sourceMap,
            '"names":[]',
            '"names":[],"sourcesContent":[]',
          ),
        },
        { source: file("schema.js", "export default ;").source },
        { source: file("schema.js", "export default {} as const;").source },
        { source: file("schema.js", "export const schema = {};").source },
        { staticImports: ["missing.js"] },
        { dynamicImports: ["schema.js"] },
      ];
      for (const invalid of [
        { adminKey: "private-literal" },
        { dependencyPaths: [] },
        { definition: undefined },
        { definition: { ...definition, path: "other.js" } },
        { definition: { ...definition, dependencies: ["local/missing"] } },
        {
          definition: {
            ...definition,
            mounts: [{ name: "missing", definitionPath: "local/missing" }],
          },
        },
        {
          components: [
            { definitionPath: "local/orphan", definition, modules: [] },
          ],
        },
        { modules: [] },
        { modules: [schema, schema] },
        ...Array.map(invalidOptions, (options) => ({
          options: { ...contents.options, ...options },
        })),
        ...Array.map(invalidFiles, (fields) => ({
          modules: [{ ...schema, ...fields }],
        })),
      ]) {
        const text = yield* encode({ ...contents, ...invalid });
        const failure = yield* Effect.flip(Artifact.decode(utf8(text)));
        expect(Artifact.InvalidArtifactError.is(failure)).toBe(true);
      }
      for (const path of [
        "/home/project",
        "C:/checkout",
        globalThis.String.raw`C:\host`,
        "//server/share",
        "../root",
        "file:///tmp",
        "a/./b",
        "a//b",
        "a/%2e%2e/b",
      ]) {
        for (const invalid of [
          { options: { ...contents.options, functionsDirectory: path } },
          {
            modules: [
              {
                ...schema,
                sourceMap: String.replace(sourceMap, "private-source.ts", path),
              },
            ],
          },
        ]) {
          const text = yield* encode({ ...contents, ...invalid });
          const failure = yield* Effect.flip(Artifact.decode(utf8(text)));
          expect(Artifact.InvalidArtifactError.is(failure)).toBe(true);
        }
      }
    }),
);
