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
const envelope = Effect.fnUntraced(function* (payload: unknown) {
  const crypto = yield* WebCrypto.WebCrypto;
  const text = yield* Schema.encodeEffect(Json)(payload);
  const bytes = new TextEncoder().encode(text);
  const checksum = yield* Effect.promise(() =>
    crypto.subtle.digest("SHA-256", bytes),
  );
  const digest = Hex.encode(new Uint8Array(checksum));
  return { digest, contents: payload };
});
const encode = (payload: unknown) =>
  envelope(payload).pipe(Effect.flatMap(Schema.encodeEffect(Json)));

it("accepts portable artifact declarations but not a plain envelope", () => {
  type PortableArtifact = Pick<
    Artifact.Artifact,
    Extract<keyof Artifact.Artifact, string>
  >;
  expectTypeOf<PortableArtifact>().toExtend<Artifact.Artifact>();
  expectTypeOf<
    Pick<Artifact.Artifact, "contents" | "digest">
  >().not.toExtend<Artifact.Artifact>();
  expectTypeOf<string>().not.toExtend<Artifact.Artifact>();
});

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
      const decoded = yield* Artifact.decode(encoded);
      expect(decoded.contents.options.externalPackages).toEqual([pin]);
      for (const builtin of ["node:sea", "node:test/reporters", "node:ffi"]) {
        const text = yield* encode({
          ...contents,
          modules: [action(builtin, []), schema],
        });
        yield* Artifact.decode(text);
      }
      const changed = String.replace(encoded, "1.2.3", "1.2.4");
      const failure = yield* Effect.flip(Artifact.decode(changed));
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
      yield* Artifact.decode(required);
      const missing = yield* encode({
        ...contents,
        modules: [commonJs, schema],
      });
      const missingPin = yield* Effect.flip(Artifact.decode(missing));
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
        const error = yield* Effect.flip(Artifact.decode(invalid));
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
        const error = yield* Effect.flip(Artifact.decode(invalid));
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
      const artifact = yield* Artifact.decode(text);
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
        const error = yield* Effect.flip(Artifact.decode(encoded));
        expect(Artifact.InvalidArtifactError.is(error)).toBe(true);
      }
    }),
);

it.effect(
  "keeps code and source maps out of diagnostics and ordinary serialization",
  () =>
    Effect.gen(function* () {
      const text = yield* encode(contents);
      const artifact = yield* Artifact.decode(text);
      const saved = yield* Artifact.encode(artifact);
      expect(saved === text).toBe(true);
      const corrupt = yield* Effect.flip(Artifact.decode(`${text}---`));
      const broken = yield* encode({
        ...contents,
        modules: [{ ...schema, source: "private-literal" }],
      });
      const malformed = yield* Effect.flip(Artifact.decode(broken));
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

it.effect("refuses to save copies without a verified payload", () =>
  Effect.gen(function* () {
    const text = yield* encode(contents);
    const artifact = yield* Artifact.decode(text);
    const copy = { ...artifact };
    expectTypeOf(copy).not.toExtend<Artifact.Artifact>();
    const mismatched = new Proxy(artifact, {
      get: (original, key) => {
        if (key === "digest") {
          return String.repeat("0", 64);
        }
        return key === "contents"
          ? original.contents
          : original.contents.version;
      },
    });
    for (const invalid of [
      structuredClone(artifact),
      { ...copy, contents: artifact.contents },
      mismatched,
    ]) {
      const failure = yield* Effect.flip(Artifact.encode(invalid));
      expect(Artifact.InvalidArtifactError.is(failure)).toBe(true);
    }
  }),
);

it.effect(
  "reads and writes canonical version 1 bytes and rejects other wire versions",
  () =>
    Effect.gen(function* () {
      const text = yield* encode(contents);
      const artifact = yield* Artifact.decode(text);
      expect(artifact.contents.version).toBe(1);
      expect(artifact.digest).toBe(
        "0771a9839358de771b8a5e88058eca33bcd92e02e4f7cfb617ce6cd5e3ad7ad4",
      );
      const saved = yield* Artifact.encode(artifact);
      expect(saved).toBe(text);
      for (const version of [0, 2]) {
        const unsupported = yield* encode({ ...contents, version });
        const failure = yield* Effect.flip(Artifact.decode(unsupported));
        expect(failure).toMatchObject({
          _tag: "UnsupportedVersionError",
          version,
        });
      }
    }),
);

it.effect(
  "reuses local artifacts and rechecks the digest and graph of marked inputs",
  () =>
    Effect.gen(function* () {
      const marker = Symbol.for("~@confect/bundle/Artifact");
      const plain = yield* envelope(contents);
      const unchecked = yield* Effect.flip(Artifact.check(plain));
      expect(Artifact.InvalidArtifactError.is(unchecked)).toBe(true);
      const marked = { ...plain, [marker]: 1 };
      const checked = yield* Artifact.check(marked);
      expect(checked).not.toBe(marked);
      const local = yield* Artifact.check(checked);
      expect(local).toBe(checked);
      const mismatch = yield* Effect.flip(
        Artifact.check({ ...marked, digest: String.repeat("0", 64) }),
      );
      expect(Artifact.DigestMismatchError.is(mismatch)).toBe(true);
      const missingSchema = yield* envelope({ ...contents, modules: [] });
      const invalid = yield* Effect.flip(
        Artifact.check({ ...missingSchema, [marker]: 1 }),
      );
      expect(invalid).toMatchObject({
        _tag: "InvalidArtifactError",
        section: "modules",
      });
    }),
);

it.effect(
  "checks version, canonical text and integrity before interpreting modules",
  () =>
    Effect.gen(function* () {
      const text = yield* encode(contents);
      const version = yield* Effect.flip(
        Artifact.decode(String.replace(text, '"version":1', '"version":2')),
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
        const error = yield* Effect.flip(Artifact.decode(altered));
        expect(Artifact.DigestMismatchError.is(error)).toBe(true);
      }
      for (const invalid of [
        "",
        "null",
        "{}",
        `${text}\n`,
        String.replace(text, '"version":1', '"version":1,"version":1'),
        String.replace(text, '"digest":"', '"digest":"x'),
        String.replace(
          text,
          '{"digest"',
          '{"adminKey":"private-literal","digest"',
        ),
      ]) {
        const error = yield* Effect.flip(Artifact.decode(invalid));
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
        const failure = yield* Effect.flip(Artifact.decode(text));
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
          const failure = yield* Effect.flip(Artifact.decode(text));
          expect(Artifact.InvalidArtifactError.is(failure)).toBe(true);
        }
      }
    }),
);
