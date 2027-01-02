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

it("keeps artifact identities separate from module and mount paths", () => {
  expectTypeOf<string>().not.toExtend<Artifact.Artifact["digest"]>();
  expectTypeOf<Artifact.ModuleChange["modulePath"]>().not.toExtend<
    Artifact.ModuleChange["definitionPath"]
  >();
  expectTypeOf<Artifact.MountChange["componentPath"]>().not.toExtend<
    Artifact.ModuleChange["definitionPath"]
  >();
  expectTypeOf<Artifact.Contents["modules"][number]["source"]>().not.toExtend<
    Artifact.Contents["modules"][number]["sourceMap"]
  >();
});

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
const contents: Artifact.EncodedContents = {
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
const envelope = Effect.fnUntraced(function* (payload: unknown) {
  const crypto = yield* WebCrypto.WebCrypto;
  const text = yield* Schema.encodeEffect(Json)(payload);
  const bytes = utf8(text);
  const checksum = yield* Effect.promise(() =>
    crypto.subtle.digest("SHA-256", bytes),
  );
  const digest = Hex.encode(new Uint8Array(checksum));
  return { digest, contents: payload };
});
const encode = (payload: unknown) =>
  envelope(payload).pipe(Effect.flatMap(Schema.encodeEffect(Json)));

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

it.effect("refuses to save copies without a verified payload", () =>
  Effect.gen(function* () {
    const text = yield* encode(contents);
    const artifact = yield* Artifact.decode(utf8(text));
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
      const artifact = yield* Artifact.decode(utf8(text));
      expect(artifact.contents.version).toBe(1);
      expect(artifact.digest).toBe(
        "0771a9839358de771b8a5e88058eca33bcd92e02e4f7cfb617ce6cd5e3ad7ad4",
      );
      const saved = yield* Artifact.encode(artifact);
      expect(saved).toEqual(utf8(text));
      for (const version of [0, 2]) {
        const unsupported = yield* encode({ ...contents, version });
        const failure = yield* Effect.flip(Artifact.decode(utf8(unsupported)));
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

const checkedArtifact = (payload: Artifact.EncodedContents) =>
  encode(payload).pipe(Effect.map(utf8), Effect.flatMap(Artifact.decode));

const parentDefinition = (
  dependencies: ReadonlyArray<string>,
  mounts: Artifact.EncodedContents["definition"]["mounts"],
) => ({
  ...file(
    "convex.config.js",
    `${Array.join(
      Array.map(
        dependencies,
        (path) =>
          `import "./_componentDeps/${NodeBuffer.Buffer.from(path).toString("base64url")}";`,
      ),
      "\n",
    )}
    export default {};`,
  ),
  dependencies,
  mounts,
});

it("requires two checked artifacts, not text, payloads or receipts", () => {
  expectTypeOf(Artifact.diff).parameters.toEqualTypeOf<
    [Artifact.Artifact, Artifact.Artifact]
  >();
  expectTypeOf(Artifact.diff).returns.toEqualTypeOf<Artifact.Diff>();
  expectTypeOf<unknown>().not.toExtend<Artifact.Artifact>();
  expectTypeOf<Uint8Array>().not.toExtend<Artifact.Artifact>();
  expectTypeOf<string>().not.toExtend<Artifact.Artifact>();
  expectTypeOf<{
    contents: Artifact.Contents;
    digest: string;
  }>().not.toExtend<Artifact.Artifact>();
  expectTypeOf<{ digest: string }>().not.toExtend<Artifact.Artifact>();
});

it.effect(
  "compares independently decoded releases without disclosing or running code",
  () =>
    Effect.gen(function* () {
      const previous = yield* checkedArtifact(contents);
      const identical = yield* checkedArtifact(contents);
      expect(Artifact.diff(previous, identical)).toEqual({
        previousDigest: previous.digest,
        nextDigest: previous.digest,
        definitions: [],
        modules: [],
        mounts: { _tag: "Complete", changes: [] },
        settings: [],
        externalPackages: [],
      });
      const changedMap = String.replace(
        sourceMap,
        "private-source",
        "private-next",
      );
      const next = yield* checkedArtifact({
        ...contents,
        definition: { ...definition, sourceMap: changedMap },
        modules: [
          {
            ...schema,
            ...file(
              "auth.config.js",
              'throw "private-code"; export default {};',
            ),
            role: "auth",
          },
          {
            ...schema,
            ...file("schema.js", 'export default "private-change";'),
            sourceMap: changedMap,
          },
        ],
      });
      const changes = Artifact.diff(previous, next);
      expect(changes.previousDigest).toBe(previous.digest);
      expect(changes.nextDigest).toBe(next.digest);
      expect(changes.definitions).toMatchObject([
        { definitionPath: "", _tag: "Modified", changed: ["sourceMap"] },
      ]);
      expect(changes.modules).toMatchObject([
        {
          definitionPath: "",
          modulePath: "auth.config.js",
          _tag: "Added",
          next: { role: "auth" },
        },
        {
          definitionPath: "",
          modulePath: "schema.js",
          _tag: "Modified",
          changed: ["source", "sourceMap"],
        },
      ]);
      expect(Artifact.diff(next, previous).modules[0]).toMatchObject({
        _tag: "Removed",
        previous: { role: "auth" },
      });
      expect(Artifact.diff(previous, next)).toEqual(changes);
      const previousBytes = yield* Artifact.encode(previous);
      const identicalBytes = yield* Artifact.encode(identical);
      const serializedChanges = yield* Schema.encodeEffect(Json)(changes);
      expect(previousBytes).toEqual(identicalBytes);
      expect(serializedChanges).not.toContain("private-");
      expect(NodeUtil.inspect(changes, { depth: null })).not.toContain(
        "private-",
      );
    }),
);

it.effect(
  "separates module paths by definition and tracks shared chunks and import kind",
  () =>
    Effect.gen(function* () {
      const definitionPath = "local/api";
      const root = parentDefinition([definitionPath], []);
      const chunk = {
        ...schema,
        ...file("_deps/ABCDEFGH.js", "export const value = 1;"),
        role: "chunk",
      } as const;
      const entry = {
        ...schema,
        ...file("api.js", 'import "./_deps/ABCDEFGH.js";'),
        role: "functions",
        staticImports: [chunk.path],
      } as const;
      const child = {
        definitionPath,
        definition,
        modules: [chunk, entry, schema],
      };
      const withChild = { ...contents, definition: root, components: [child] };
      const previous = yield* checkedArtifact(withChild);
      const next = yield* checkedArtifact({
        ...withChild,
        modules: [{ ...schema, ...file("schema.js", "export default {};") }],
        components: [
          {
            ...child,
            definition: {
              ...definition,
              ...file("convex.config.js", 'export default "private-child";'),
            },
            modules: [
              { ...chunk, ...file(chunk.path, "export const value = 2;") },
              {
                ...entry,
                ...file(entry.path, 'void import("./_deps/ABCDEFGH.js");'),
                staticImports: [],
                dynamicImports: [chunk.path],
              },
              {
                ...schema,
                sourceMap: String.replace(
                  sourceMap,
                  "private-source",
                  "private-child",
                ),
              },
            ],
          },
        ],
      });
      const changes = Artifact.diff(previous, next);
      expect(changes.definitions).toMatchObject([
        { _tag: "Modified", definitionPath, changed: ["source"] },
      ]);
      expect(changes.modules).toMatchObject([
        { definitionPath: "", modulePath: "schema.js", changed: ["source"] },
        {
          definitionPath,
          modulePath: chunk.path,
          changed: ["source"],
          next: { role: "chunk" },
        },
        {
          definitionPath,
          modulePath: entry.path,
          changed: ["source", "metadata"],
          previous: { staticImports: [chunk.path] },
          next: { dynamicImports: [chunk.path] },
        },
        { definitionPath, modulePath: "schema.js", changed: ["sourceMap"] },
      ]);
      expect(NodeUtil.inspect(changes, { depth: null })).not.toContain(
        "private-",
      );
      const withoutChild = yield* checkedArtifact(contents);
      expect(Artifact.diff(withoutChild, previous).definitions).toMatchObject([
        {
          _tag: "Modified",
          definitionPath: "",
          changed: ["source", "metadata"],
          next: { dependencies: [definitionPath] },
        },
        { _tag: "Added", definitionPath },
      ]);
      const removed = Artifact.diff(previous, withoutChild);
      expect(removed.definitions[1]).toMatchObject({
        _tag: "Removed",
        definitionPath,
      });
      expect(Array.map(removed.modules, (module) => module._tag)).toEqual([
        "Removed",
        "Removed",
        "Removed",
      ]);
      expect(removed.mounts).toEqual({ _tag: "Complete", changes: [] });
    }),
);

it.effect(
  "expands repeated nested mounts and separates retargets from order changes",
  () =>
    Effect.gen(function* () {
      const parent = "local/parent";
      const first = "local/first";
      const second = "local/second";
      const parents = [
        { name: "constructor", definitionPath: parent },
        { name: "__proto__", definitionPath: parent },
      ];
      const release = (target: string, mounts = parents) =>
        checkedArtifact({
          ...contents,
          definition: parentDefinition([parent], mounts),
          components: [
            { definitionPath: first, definition, modules: [] },
            {
              definitionPath: parent,
              definition: parentDefinition(
                [first, second],
                [{ name: "leaf", definitionPath: target }],
              ),
              modules: [],
            },
            { definitionPath: second, definition, modules: [] },
          ],
        });
      const previous = yield* release(first);
      const reorderedArtifact = yield* release(first, Array.reverse(parents));
      const reordered = Artifact.diff(previous, reorderedArtifact);
      expect(reordered.definitions).toMatchObject([
        { definitionPath: "", changed: ["metadata"] },
      ]);
      expect(reordered.mounts).toEqual({ _tag: "Complete", changes: [] });
      const retargetedArtifact = yield* release(second);
      const retargeted = Artifact.diff(previous, retargetedArtifact);
      expect(retargeted.definitions).toMatchObject([
        { definitionPath: parent, changed: ["metadata"] },
      ]);
      expect(retargeted.mounts).toEqual({
        _tag: "Complete",
        changes: Array.map(
          ["__proto__/leaf", "constructor/leaf"],
          (componentPath) => ({
            _tag: "Retargeted",
            componentPath,
            previousDefinitionPath: first,
            nextDefinitionPath: second,
          }),
        ),
      });
      const renamedArtifact = yield* release(first, [
        parents[0],
        { name: "renamed", definitionPath: parent },
      ]);
      const renamed = Artifact.diff(previous, renamedArtifact);
      expect(renamed.mounts).toEqual({
        _tag: "Complete",
        changes: [
          {
            _tag: "Removed",
            componentPath: "__proto__",
            definitionPath: parent,
          },
          {
            _tag: "Removed",
            componentPath: "__proto__/leaf",
            definitionPath: first,
          },
          { _tag: "Added", componentPath: "renamed", definitionPath: parent },
          {
            _tag: "Added",
            componentPath: "renamed/leaf",
            definitionPath: first,
          },
        ],
      });
    }),
);

const repeatedMounts = (definitionPath: string) =>
  parentDefinition(
    [definitionPath],
    [
      { name: "left", definitionPath },
      { name: "right", definitionPath },
    ],
  );

it.effect(
  "bounds exponential mount expansion without dropping definition changes",
  () =>
    Effect.gen(function* () {
      const paths = Array.makeBy(
        32,
        (index) =>
          `local/level${String.padStart(globalThis.String(index), 2, "0")}`,
      );
      const fanout = yield* checkedArtifact({
        ...contents,
        definition: repeatedMounts(paths[0]),
        components: Array.map(paths, (definitionPath, index) => ({
          definitionPath,
          definition:
            index === paths.length - 1
              ? definition
              : repeatedMounts(paths[index + 1]),
          modules: [],
        })),
      });
      const previous = yield* checkedArtifact(contents);
      const changes = Artifact.diff(previous, fanout);
      expect(changes.definitions).toHaveLength(paths.length + 1);
      expect(changes.mounts).toEqual({
        _tag: "ExpansionLimitExceeded",
        limit: 1024,
      });
      expect(Artifact.diff(fanout, previous).mounts).toEqual(changes.mounts);
      expect(Artifact.diff(fanout, fanout).mounts).toEqual({
        _tag: "Complete",
        changes: [],
      });
    }),
);

it.effect(
  "reports runtime, settings, pin and metadata-only package changes",
  () =>
    Effect.gen(function* () {
      const action = {
        ...schema,
        ...file("action.js", '"use node"; export const value = 1;'),
        runtime: "Node",
        role: "functions",
        externalPackages: [],
      } as const;
      const pin = {
        name: "constructor",
        version: "1.2.3",
        imported: true,
        dependencies: [],
      };
      const peer = { ...pin, name: "peer" };
      const previous = yield* checkedArtifact({
        ...contents,
        options: {
          ...contents.options,
          externalPackages: [pin, peer, { ...pin, name: "removed" }],
        },
        modules: [action, schema],
      });
      const updatedPin = { ...pin, version: "1.2.4", dependencies: ["peer"] };
      const updatedPeer = { ...peer, imported: false };
      const added = { ...pin, name: "added" };
      const next = yield* checkedArtifact({
        ...contents,
        options: {
          functionsDirectory: "backend",
          convexVersion: "1.51.3",
          nodeVersion: "24",
          nodeDefaultMemoryMb: 512,
          externalPackages: [added, updatedPin, updatedPeer],
        },
        modules: [{ ...action, externalPackages: [pin.name] }, schema],
      });
      const changes = Artifact.diff(previous, next);
      expect(changes.modules).toMatchObject([
        {
          modulePath: action.path,
          changed: ["metadata"],
          previous: { externalPackages: [] },
          next: { externalPackages: [pin.name] },
        },
      ]);
      expect(changes.settings).toEqual([
        { _tag: "convexVersion", previous: "1.51.2", next: "1.51.3" },
        { _tag: "functionsDirectory", previous: "convex", next: "backend" },
        { _tag: "nodeDefaultMemoryMb", previous: null, next: 512 },
        { _tag: "nodeVersion", previous: null, next: "24" },
      ]);
      expect(changes.externalPackages).toEqual([
        { _tag: "Added", next: added },
        { _tag: "Modified", previous: pin, next: updatedPin },
        { _tag: "Modified", previous: peer, next: updatedPeer },
        { _tag: "Removed", previous: { ...pin, name: "removed" } },
      ]);
      const isolate = yield* checkedArtifact({
        ...contents,
        modules: [
          {
            ...schema,
            ...file(action.path, "export const value = 1;"),
            role: "functions",
          },
          schema,
        ],
      });
      expect(Artifact.diff(next, isolate).modules).toMatchObject([
        {
          modulePath: action.path,
          changed: ["source", "metadata"],
          previous: { runtime: "Node" },
          next: { runtime: "Convex" },
        },
      ]);
    }),
);
