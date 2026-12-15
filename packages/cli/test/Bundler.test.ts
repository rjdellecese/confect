import * as Number from "effect/Number";
import * as Predicate from "effect/Predicate";
import * as Option from "effect/Option";
import { pipe } from "effect/Function";
import * as String from "effect/String";
import * as Record from "effect/Record";
import * as Array from "effect/Array";
import { pathToFileURL } from "node:url";
import * as FileSystem from "effect/FileSystem";
import * as Console from "effect/Console";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Path from "effect/Path";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, layer } from "@effect/vitest";
import { vi } from "vitest";
import * as esbuild from "esbuild";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as References from "effect/References";
import * as Result from "effect/Result";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Bundler from "@confect/cli/Bundler";

vi.mock("esbuild", (importOriginal) =>
  importOriginal<typeof esbuild>().then((original) => ({
    ...original,
    build: vi.fn<typeof original.build>(original.build),
  })),
);

const bundleFixture = Effect.fnUntraced(function* (
  ...args: Parameters<typeof Bundler.bundle>
) {
  const { module, metafile } = yield* Bundler.bundle(...args);
  assert(Predicate.isObject(module));
  return { module, metafile };
});

const importFixture = Effect.fnUntraced(function* (
  module: unknown,
  name: string,
) {
  assert(Predicate.hasProperty(module, name));
  const loaded = yield* Effect.promise(() => Promise.resolve(module[name]));
  assert(Predicate.isObject(loaded));
  return loaded;
});

const BundlerLayer = Layer.mergeAll(NodePath.layer, NodeFileSystem.layer);

const tsconfigContents = `{
  "compilerOptions": {
    "moduleResolution": "Bundler",
    "paths": {
      "~/*": [
        "./*"
      ]
    }
  }
}`;

layer(BundlerLayer)("bundle", (it) => {
  it.effect(
    "bundles imports that resolve through tsconfig path aliases (regression for 9.0.0-next.4)",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempDir = yield* fs.makeTempDirectoryScoped();

        yield* fs.writeFileString(
          path.join(tempDir, "tsconfig.json"),
          tsconfigContents,
        );
        yield* fs.writeFileString(
          path.join(tempDir, "sibling.ts"),
          `export const value = "bundled";\n`,
        );
        const entry = path.join(tempDir, "entry.ts");
        yield* fs.writeFileString(
          entry,
          `import { value } from "~/sibling";\nexport default value;\n`,
        );

        const bundled = yield* bundleFixture(entry);
        expect(bundled.module.default).toBe("bundled");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "bundles first-party workspace deps whose dist uses extensionless relative imports",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempDir = yield* fs.makeTempDirectoryScoped();

        const pkgDir = path.join(tempDir, "pkg");
        yield* fs.makeDirectory(path.join(pkgDir, "dist", "Scenario"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          path.join(pkgDir, "package.json"),
          `{ "name": "@scope/lib", "type": "module", "exports": { "./Scenario": "./dist/Scenario.js" } }\n`,
        );
        yield* fs.writeFileString(
          path.join(pkgDir, "dist", "Scenario.js"),
          `export { value } from "./Scenario/Inner";\n`,
        );
        yield* fs.writeFileString(
          path.join(pkgDir, "dist", "Scenario", "Inner.js"),
          `export const value = "bundled";\n`,
        );

        // Symlink into node_modules the way pnpm/npm/yarn link a workspace dep;
        // realpath must follow it back to `pkg/` to recognize it as first-party.
        yield* fs.makeDirectory(path.join(tempDir, "node_modules", "@scope"), {
          recursive: true,
        });
        yield* fs.symlink(
          pkgDir,
          path.join(tempDir, "node_modules", "@scope", "lib"),
        );

        const entry = path.join(tempDir, "entry.ts");
        yield* fs.writeFileString(
          entry,
          `import { value } from "@scope/lib/Scenario";\nexport default value;\n`,
        );

        const bundled = yield* bundleFixture(entry);
        expect(bundled.module.default).toBe("bundled");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "bundles first-party workspace deps whose exports declare only the import condition",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempDir = yield* fs.makeTempDirectoryScoped();

        const pkgDir = path.join(tempDir, "pkg");
        yield* fs.makeDirectory(path.join(pkgDir, "dist", "Widget"), {
          recursive: true,
        });
        // Conditional `exports` with only `import`/`types`—no
        // `require`/`default`. CommonJS resolution (`createRequire`) throws
        // ERR_PACKAGE_PATH_NOT_EXPORTED for this shape, so it only bundles
        // once resolution honors the ESM `import` condition.
        yield* fs.writeFileString(
          path.join(pkgDir, "package.json"),
          `{ "name": "@scope/esm-lib", "type": "module", "exports": { "./*": { "types": "./dist/*.d.ts", "import": "./dist/*.js" } } }\n`,
        );
        yield* fs.writeFileString(
          path.join(pkgDir, "dist", "Widget.js"),
          `export { value } from "./Widget/Inner";\n`,
        );
        yield* fs.writeFileString(
          path.join(pkgDir, "dist", "Widget", "Inner.js"),
          `export const value = "bundled";\n`,
        );

        yield* fs.makeDirectory(path.join(tempDir, "node_modules", "@scope"), {
          recursive: true,
        });
        yield* fs.symlink(
          pkgDir,
          path.join(tempDir, "node_modules", "@scope", "esm-lib"),
        );

        const entry = path.join(tempDir, "entry.ts");
        yield* fs.writeFileString(
          entry,
          `import { value } from "@scope/esm-lib/Widget";\nexport default value;\n`,
        );

        const bundled = yield* bundleFixture(entry);
        expect(bundled.module.default).toBe("bundled");
      }).pipe(Effect.scoped),
  );

  it.effect("keeps true third-party node_modules deps external", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      // Entry lives under the repo so the externalized `effect` resolves from
      // the temp `.mjs` (externals load relative to it, not bundled).
      const tempDir = yield* fs.makeTempDirectoryScoped({
        directory: process.cwd(),
      });

      const entry = path.join(tempDir, "entry.ts");
      yield* fs.writeFileString(
        entry,
        `import { pipe } from "effect/Function";\nexport default pipe(1, (n) => n + 1);\n`,
      );

      const bundled = yield* bundleFixture(entry);
      expect(bundled.module.default).toBe(2);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "rewrites import.meta.url inside the bundle to the original source path",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempDir = yield* fs
          .makeTempDirectoryScoped()
          .pipe(Effect.flatMap((directory) => fs.realPath(directory)));

        const entry = path.join(tempDir, "entry.ts");
        yield* fs.writeFileString(entry, `export default import.meta.url;\n`);

        const bundled = yield* bundleFixture(entry);
        // esbuild canonicalizes `import.meta.url` to the entry's real path, so
        // resolve symlinks before comparing—otherwise this fails when the
        // temp dir lives under a symlinked root (e.g. macOS `/tmp` ->
        // `/private/tmp`).
        const realEntry = yield* fs.realPath(entry);
        expect(bundled.module.default).toBe(pathToFileURL(realEntry).href);
      }).pipe(Effect.scoped),
  );
});

layer(BundlerLayer)("importersOfPackage", (it) => {
  // The two shapes `@confect/server` takes in the wild: externalized in a
  // published install, bundled in this monorepo (a symlinked workspace dep whose
  // realpath is outside `node_modules`). Matching on the resolved path would
  // only ever catch one of them, so the lookup reads the original specifier.
  it.effect("finds an importer of an externalized package", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      // Under the repo so the externalized `effect` resolves from the entry.
      const tempDir = yield* fs.makeTempDirectoryScoped({
        directory: process.cwd(),
      });

      const entry = path.join(tempDir, "entry.ts");
      yield* fs.writeFileString(
        entry,
        `import { pipe } from "effect/Function";\nexport default pipe(1, (n) => n + 1);\n`,
      );

      const bundled = yield* bundleFixture(entry);

      expect(
        Bundler.importersOfPackage(bundled, "effect", () => true),
      ).toStrictEqual([yield* fs.realPath(entry)]);
    }).pipe(Effect.scoped),
  );

  it.effect("finds an importer of a bundled workspace package", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempDir = yield* fs.makeTempDirectoryScoped();

      const pkgDir = path.join(tempDir, "pkg");
      yield* fs.makeDirectory(path.join(pkgDir, "dist"), { recursive: true });
      yield* fs.writeFileString(
        path.join(pkgDir, "package.json"),
        `{ "name": "@scope/lib", "type": "module", "exports": { ".": "./dist/index.js" } }\n`,
      );
      yield* fs.writeFileString(
        path.join(pkgDir, "dist", "index.js"),
        `export const value = "bundled";\n`,
      );

      yield* fs.makeDirectory(path.join(tempDir, "node_modules", "@scope"), {
        recursive: true,
      });
      yield* fs.symlink(
        pkgDir,
        path.join(tempDir, "node_modules", "@scope", "lib"),
      );

      const entry = path.join(tempDir, "entry.ts");
      yield* fs.writeFileString(
        entry,
        `import { value } from "@scope/lib";\nexport default value;\n`,
      );

      const bundled = yield* bundleFixture(entry);

      // The import resolved to an absolute path inside `pkg/dist`, yet the
      // package is still found by name. Canonicalize the returned path because
      // macOS exposes the same temporary directory through both `/var` and
      // `/private/var`.
      const importers = Bundler.importersOfPackage(
        bundled,
        "@scope/lib",
        () => true,
      );
      const actual = yield* Effect.forEach(
        importers,
        (importer) => fs.realPath(importer),
        { concurrency: 1 },
      );
      expect(actual).toStrictEqual([yield* fs.realPath(entry)]);
    }).pipe(Effect.scoped),
  );

  it.effect("matches subpath imports and honours the `where` filter", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempDir = yield* fs.makeTempDirectoryScoped({
        directory: process.cwd(),
      });

      // Only the sibling imports `effect/*`; the entry re-exports it.
      const sibling = path.join(tempDir, "sibling.ts");
      yield* fs.writeFileString(
        sibling,
        `import { pipe } from "effect/Function";\nexport default pipe(1, (n) => n + 1);\n`,
      );
      const entry = path.join(tempDir, "entry.ts");
      yield* fs.writeFileString(
        entry,
        `export { default } from "./sibling";\n`,
      );

      const bundled = yield* bundleFixture(entry);
      const realSibling = yield* fs.realPath(sibling);

      expect(
        Bundler.importersOfPackage(bundled, "effect", () => true),
      ).toStrictEqual([realSibling]);
      expect(
        Bundler.importersOfPackage(
          bundled,
          "effect",
          (absolutePath) => absolutePath !== realSibling,
        ),
      ).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});

const fixture = Effect.fn("Bundler.test.fixture")(function* (
  files: Readonly<Record<string, string>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs
    .makeTempDirectoryScoped()
    .pipe(Effect.flatMap((temporary) => fs.realPath(temporary)));
  for (const [name, contents] of Record.toEntries(files)) {
    const file = path.join(directory, name);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, contents);
  }
  return {
    directory,
    fs,
    path,
    file: (name: string) => path.join(directory, name),
  };
});

layer(BundlerLayer)("check", (it) => {
  it.effect.each(["individual", "shared"] as const)(
    "checks aliases and dependencies without executing them in %s builds",
    (mode) =>
      Effect.gen(function* () {
        const { file, fs, directory } = yield* fixture({
          "tsconfig.json": '{"compilerOptions":{"paths":{"~/*":["./src/*"]}}}',
          "entry.ts":
            'import "~/dependency"; throw new Error("Entry must not execute"); export default {};',
          "src/dependency.ts":
            'throw new Error("Dependency must not execute"); export {};',
        });
        const entry = file("entry.ts");
        const checked = Match.value(mode).pipe(
          Match.literalsExhaustive({
            individual: () => Bundler.check(entry),
            shared: () => Bundler.withBatch([entry], Bundler.check(entry)),
          }),
        );
        yield* checked;
        const actual2 = yield* fs.readDirectory(directory);
        expect(actual2).toHaveLength(3);
        yield* fs.writeFileString(
          file("src/dependency.ts"),
          "export default ;",
        );
        const failed = yield* Effect.result(checked);
        expect(failed).toMatchObject({
          _tag: "Failure",
          failure: {
            _tag: "BundlerError",
            cause: { errors: expect.any(globalThis.Array) },
          },
        });
        const actual3 = yield* fs.readDirectory(directory);
        expect(actual3).toHaveLength(3);
      }).pipe(Effect.scoped),
  );
});

layer(BundlerLayer)("bundleWorkspacePlugin", (it) => {
  it.effect("shares real paths only until the next rebuild", () =>
    Effect.gen(function* () {
      const { directory, file, fs, path } = yield* fixture({
        "entry.ts": 'import "linked"; import "./other";',
        "other.ts": 'import "linked";',
        "first/package.json": '{"exports":"./index.js"}',
        "first/index.js": 'console.log("first");',
        "second/package.json": '{"exports":"./index.js"}',
        "second/index.js": 'console.log("second");',
      });
      const link = file("node_modules/linked");
      yield* fs.makeDirectory(file("node_modules"));
      yield* fs.symlink(file("first"), link);
      const realPath = vi.fn<typeof fs.realPath>(fs.realPath);
      const context = yield* Effect.acquireRelease(
        Effect.promise(() =>
          esbuild.context({
            absWorkingDir: directory,
            entryPoints: ["./entry.ts"],
            bundle: true,
            write: false,
            plugins: [
              Bundler.bundleWorkspacePlugin(path, { ...fs, realPath }, []),
            ],
          }),
        ),
        (build) => Effect.promise(() => build.dispose()),
      );
      const rebuild = Effect.promise(() => context.rebuild());
      yield* rebuild;
      expect(realPath).toHaveBeenCalledTimes(1);
      yield* rebuild;
      expect(realPath).toHaveBeenCalledTimes(2);
      yield* fs.remove(link);
      yield* fs.symlink(file("second"), link);
      const result = yield* rebuild;
      expect(result.outputFiles[0].text).toContain("second");
      expect(realPath).toHaveBeenCalledTimes(3);
    }).pipe(Effect.scoped),
  );
});

layer(BundlerLayer)("withBatch", (it) => {
  it.effect(
    "retries failed real paths and shares successful ones across entries",
    () =>
      Effect.gen(function* () {
        const { file, fs, path } = yield* fixture({
          "node_modules/shared/index.js": "export default 1;",
          "first.ts": 'import "shared"; import "./middle";',
          "middle.ts": 'import "shared"; import "./last";',
          "last.ts": 'import "shared";',
          "second.ts": 'import "shared";',
        });
        const shared = file("node_modules/shared/index.js");
        const lookup = vi
          .fn<typeof fs.realPath>(fs.realPath)
          .mockImplementationOnce(() => fs.realPath(file("missing")));
        yield* Bundler.withBatch(
          [file("first.ts"), file("second.ts")],
          Bundler.check(file("first.ts")),
        ).pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            realPath: (source) =>
              path.relative(shared, source) === ""
                ? lookup(source)
                : fs.realPath(source),
          }),
        );
        expect(lookup).toHaveBeenCalledTimes(2);
      }).pipe(Effect.scoped),
  );

  it.effect("uses native node conditions for inherited package aliases", () =>
    Effect.gen(function* () {
      const { file } = yield* fixture({
        "tsconfig.json": '{"extends":"fixture"}',
        "entry.ts": 'export { value } from "node-alias";',
        "node_modules/fixture/package.json":
          '{"exports":{"types":"./types.json","node":"./node.json","require":"./require.json"}}',
        "node_modules/fixture/types.json":
          '{"compilerOptions":{"paths":{"types-alias":["./value.ts"]}}}',
        "node_modules/fixture/node.json":
          '{"compilerOptions":{"paths":{"node-alias":["./value.ts"]}}}',
        "node_modules/fixture/require.json":
          '{"compilerOptions":{"paths":{"require-alias":["./value.ts"]}}}',
        "node_modules/fixture/value.ts": 'export const value = "native-node";',
      });
      const entry = file("entry.ts");
      expect((yield* bundleFixture(entry)).module.value).toBe("native-node");
      expect(
        (yield* Bundler.withBatch([entry], bundleFixture(entry))).module.value,
      ).toBe("native-node");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "preserves local aliases when a missing relative base only produces a warning",
    () =>
      Effect.gen(function* () {
        const { file } = yield* fixture({
          "tsconfig.json":
            '{"extends":"./missing.json","compilerOptions":{"paths":{"alias":["./value.ts"]}}}',
          "value.ts": 'export const value = "local";',
          "entry.ts": 'export { value } from "alias";',
        });
        const entry = file("entry.ts");
        expect((yield* bundleFixture(entry)).module.value).toBe("local");
        expect(
          (yield* Bundler.withBatch([entry], bundleFixture(entry))).module
            .value,
        ).toBe("local");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps entry-specific inherited transforms for a shared source",
    () =>
      Effect.gen(function* () {
        const { file } = yield* fixture({
          "base.json": '{"compilerOptions":{"useDefineForClassFields":false}}',
          "tsconfig.json": '{"extends":"./base.json"}',
          "nested/tsconfig.json":
            '{"extends":"../base.json","compilerOptions":{"useDefineForClassFields":true}}',
          "first.ts": 'export { value } from "./shared";',
          "nested/second.ts": 'export { value } from "../shared";',
          "shared.ts":
            'class Base { set field(value) { this.received = value; } } class Derived extends Base { field = "assigned"; } export const value = new Derived().received ?? "defined";',
        });
        const first = file("first.ts");
        const second = file("nested/second.ts");
        const bundled = yield* Bundler.withBatch(
          [first, second],
          Effect.all([bundleFixture(first), bundleFixture(second)], {
            concurrency: 1,
          }),
        );
        expect(Array.map(bundled, (result) => result.module.value)).toEqual([
          "assigned",
          "defined",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not discover imported nested configuration when the entry has none",
    () =>
      Effect.gen(function* () {
        const { file } = yield* fixture({
          "entry.ts": 'export { value } from "./nested/shared";',
          "nested/tsconfig.json": '{"extends":',
          "nested/shared.ts": "export const value = 1;",
        });
        expect((yield* bundleFixture(file("entry.ts"))).module.value).toBe(1);
        expect(
          (yield* Bundler.withBatch(
            [file("entry.ts")],
            bundleFixture(file("entry.ts")),
          )).module.value,
        ).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    { name: "absent exports", manifest: '{"tsconfig":"base.json"}' },
    {
      name: "null exports",
      manifest: '{"exports":null,"main":"index.js","tsconfig":"base.json"}',
    },
  ])(
    "uses inherited package configuration with $name for individual and shared bundles",
    ({ manifest }) =>
      Effect.gen(function* () {
        const { file } = yield* fixture({
          "tsconfig.json": '{"extends":"@fixture/config"}',
          "node_modules/@fixture/config/package.json": manifest,
          "node_modules/@fixture/config/index.js":
            'export const value = "not-a-config";',
          "node_modules/@fixture/config/base.json":
            '{"compilerOptions":{"paths":{"alias":["./value.ts"]},"useDefineForClassFields":false}}',
          "node_modules/@fixture/config/value.ts":
            'export const value = "inherited";',
          "entry.ts":
            'import { value } from "alias"; class Base { set field(value) { this.received = value; } } class Derived extends Base { field = value; } export default new Derived().received;',
        });
        const entry = file("entry.ts");
        expect((yield* bundleFixture(entry)).module.default).toBe("inherited");
        expect(
          (yield* Bundler.withBatch([entry], bundleFixture(entry))).module
            .default,
        ).toBe("inherited");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "preserves native self-reference conditions in individual and batch builds, with and without NODE_OPTIONS conditions",
    () =>
      Effect.gen(function* () {
        const { file } = yield* fixture({
          "package.json":
            '{"name":"@fixture/backend.v1","type":"module","exports":{".":{"import":"./import.ts","require":"./require.ts"},"./*":"./*.ts"}}',
          "tsconfig.json": tsconfigContents,
          "import.ts": 'export const value = "import";',
          "require.ts": 'export const value = "require";',
          "leaf.ts": "export const shared = {};",
          "shared.ts":
            'import { value } from "@fixture/backend.v1"; import other from "@fixture/backend.v1-extra"; export { shared } from "@fixture/backend.v1/leaf"; export const values = [value, require("@fixture/backend.v1").value, other];',
          "first.ts": 'export { shared, values } from "~/shared";',
          "nested/second.ts": 'export { shared, values } from "~/shared";',
          "node_modules/@fixture/backend.v1-extra/package.json":
            '{"type":"module","exports":"./index.js"}',
          "node_modules/@fixture/backend.v1-extra/index.js":
            'export default "external";',
        });
        const individual = yield* bundleFixture(file("first.ts"));
        const [first, second] = yield* Bundler.withBatch(
          [file("first.ts"), file("nested/second.ts")],
          Effect.all(
            [
              bundleFixture(file("first.ts")),
              bundleFixture(file("nested/second.ts")),
            ],
            { concurrency: 1 },
          ),
        );
        const services = yield* ConfigProvider.fromUnknown({
          NODE_OPTIONS: "--conditions=custom",
        }).pipe(ConfigProvider.layer, Layer.build);
        const conditioned = yield* Bundler.withBatch(
          [file("first.ts"), file("nested/second.ts")],
          bundleFixture(file("nested/second.ts")),
        ).pipe(Effect.provideContext(services));
        for (const bundled of [individual, first, second, conditioned]) {
          expect(bundled.module.values).toEqual([
            "import",
            "require",
            "external",
          ]);
          expect(
            Bundler.importersOfPackage(
              bundled,
              "@fixture/backend.v1",
              () => true,
            ),
          ).toEqual([file("shared.ts")]);
          expect(bundled.metafile.inputs[file("leaf.ts")]).toBeDefined();
          expect(
            Array.some(Record.keys(bundled.metafile.inputs), (input) =>
              pipe(input, String.includes("node_modules")),
            ),
          ).toBe(false);
        }
        expect(first.module.shared).toBe(second.module.shared);
      }).pipe(Effect.scoped),
  );

  it.effect("does not diagnose unused or successful batches", () =>
    Effect.gen(function* () {
      const { file } = yield* fixture({ "first.ts": "export default 1;" });
      const events: Array<Logger.Options<unknown>> = [];
      const services4 = yield* Layer.build(
        Logger.layer([
          Logger.make((event) => {
            events.push(event);
          }),
        ]),
      );
      yield* Effect.gen(function* () {
        yield* Bundler.withBatch(["/missing/entry.ts"], Effect.void);
        yield* Bundler.withBatch(
          [file("first.ts")],
          bundleFixture(file("first.ts")),
        );
      }).pipe(
        Effect.provideContext(services4),
        Effect.provideService(References.MinimumLogLevel, "Debug"),
      );
      expect(events).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps canonical metadata through source and temporary symlinks",
    () =>
      Effect.gen(function* () {
        const { file, fs, path, directory } = yield* fixture({
          "source/first.ts": 'export { shared } from "./shared";',
          "source/second.ts":
            'export { shared } from "./shared"; export { default } from "./warning";',
          "source/shared.ts":
            'export { default as value } from "dependency"; export const shared = {};',
          "source/warning.ts": "export default { duplicate: 1, duplicate: 2 };",
          "source/node_modules/dependency/package.json":
            '{ "type": "module", "exports": "./index.js" }',
          "source/node_modules/dependency/index.js":
            'export default "external";',
        });
        yield* fs.symlink(file("source"), file("linked-source"));
        yield* fs.symlink(directory, file("linked-temp"));
        const entries = [
          file("linked-source/first.ts"),
          file("linked-source/second.ts"),
        ] as const;
        const messages: Array<unknown> = [];
        const console = yield* Console.Console;
        const outputs = yield* Bundler.withBatch(
          entries,
          Effect.gen(function* () {
            const first = yield* bundleFixture(entries[0]);
            expect(messages).toHaveLength(1);
            const second = yield* bundleFixture(entries[1]);
            expect(first.module.shared).toBe(second.module.shared);
            expect(Record.keys(first.metafile.inputs).sort()).toEqual(
              [
                yield* fs.realPath(file("source/first.ts")),
                yield* fs.realPath(file("source/shared.ts")),
              ].sort(),
            );
            const actual4 = yield* Bundler.directlyImports(
              first,
              file("linked-source/first.ts"),
              file("linked-source/shared.ts"),
            );
            expect(actual4).toBe(true);
            expect(
              Bundler.importersOfPackage(first, "dependency", () => true),
            ).toEqual([yield* fs.realPath(file("source/shared.ts"))]);
            expect(messages).toHaveLength(1);
            expect(
              Array.join(Array.map(messages, globalThis.String), "\n"),
            ).toContain("warning.ts");
            const artifacts = Record.keys(second.metafile.outputs);
            expect(artifacts.length).toBeGreaterThan(1);
            for (const output of artifacts) {
              const canonical = yield* fs.realPath(output);
              expect(output).toBe(canonical);
            }
            return artifacts;
          }),
        ).pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            makeTempDirectoryScoped: (options) =>
              fs.makeTempDirectoryScoped({
                ...options,
                directory: file("linked-temp"),
              }),
          }),
          Effect.provideService(
            Console.Console,
            Object.assign(Object.create(console), {
              error: (...args: ReadonlyArray<unknown>) => {
                messages.push(...args);
              },
            }),
          ),
        );
        for (const output of outputs) {
          const exists = yield* fs.exists(path.dirname(output));
          expect(exists).toBe(false);
        }
      }).pipe(Effect.scoped),
  );

  it.effect("reuses an enclosing batch for a nested subset", () =>
    Effect.gen(function* () {
      const { file } = yield* fixture({
        "shared.ts": "export const shared = {};",
        "first.ts": 'export { shared } from "./shared";',
        "second.ts": 'export { shared } from "./shared";',
      });
      yield* Bundler.withBatch(
        [file("first.ts"), file("second.ts")],
        Effect.gen(function* () {
          const first = yield* bundleFixture(file("first.ts"));
          const second = yield* Bundler.withBatch(
            [file("second.ts")],
            bundleFixture(file("second.ts")),
          );
          expect(first.module.shared).toBe(second.module.shared);
        }),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("does not touch unused entries and preserves the inner error", () =>
    Effect.gen(function* () {
      const actual5 = yield* Bundler.withBatch(
        ["/missing/entry.ts"],
        Effect.succeed(42),
      );
      expect(actual5).toBe(42);
      const failure = yield* Bundler.withBatch(
        ["/missing/entry.ts"],
        Effect.fail("inner failure"),
      ).pipe(Effect.result);
      expect(failure).toEqual(Result.fail("inner failure"));
    }),
  );

  it.effect(
    "shares dependency evaluation across concurrent callers and isolates each input graph",
    () =>
      Effect.gen(function* () {
        const { file, fs } = yield* fixture({
          "shared.ts":
            "export const state = { count: 0 }; export const next = () => ++state.count;",
          "first.ts":
            'import { state, next } from "./shared"; export { state }; export const count = next();',
          "nested/second.ts":
            'import { state, next } from "../shared"; export { state }; export const count = next(); export { platform } from "./server";',
          "nested/server.ts": 'export { platform } from "node:os";',
        });
        const entries = [file("first.ts"), file("nested/second.ts")] as const;
        const [first, second] = yield* Bundler.withBatch(
          entries,
          Effect.all([bundleFixture(entries[0]), bundleFixture(entries[1])], {
            concurrency: 4,
          }),
        );
        expect(first.module.state).toBe(second.module.state);
        assert(typeof first.module.count === "number");
        assert(typeof second.module.count === "number");
        expect(
          [first.module.count, second.module.count].sort(Number.Order),
        ).toEqual([1, 2]);
        expect(Record.keys(first.metafile.inputs).sort()).toEqual(
          [
            yield* fs.realPath(file("first.ts")),
            yield* fs.realPath(file("shared.ts")),
          ].sort(),
        );
        expect(
          Bundler.importersOfPackage(first, "node:os", () => true),
        ).toEqual([]);
        expect(
          Bundler.importersOfPackage(second, "node:os", () => true),
        ).toEqual([yield* fs.realPath(file("nested/server.ts"))]);
        const actual6 = yield* Bundler.directlyImports(
          first,
          file("first.ts"),
          file("shared.ts"),
        );
        expect(actual6).toBe(true);
        const actual7 = yield* Bundler.directlyImports(
          first,
          file("first.ts"),
          file("nested/server.ts"),
        );
        expect(actual7).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "traverses cyclic diamond input and output graphs without including unrelated entries",
    () =>
      Effect.gen(function* () {
        const { file, fs, path } = yield* fixture({
          "first.ts":
            'export const root = {}; export const branches = { get left() { return import("./left"); }, get right() { return import("./right"); } };',
          "left.ts":
            'export { shared, cycle, basename } from "./shared"; export const side = "left";',
          "right.ts":
            'export { shared, cycle, basename } from "./shared"; export const side = "right";',
          "shared.ts":
            'export const shared = {}; export const cycle = { get first() { return import("./first"); } }; export { basename } from "node:path";',
          "unrelated.ts": 'export { platform } from "node:os";',
        });
        const entries = [file("first.ts"), file("unrelated.ts")] as const;
        yield* Bundler.withBatch(
          entries,
          Effect.gen(function* () {
            const first = yield* bundleFixture(entries[0]);
            const snapshot = structuredClone(first.metafile);
            const unrelated = yield* bundleFixture(entries[1]);
            const repeated = yield* bundleFixture(entries[0]);

            const actual8 = yield* Effect.forEach(
              ["first.ts", "left.ts", "right.ts", "shared.ts"],
              (name) => fs.realPath(file(name)),
              { concurrency: 1 },
            );
            expect(Record.keys(first.metafile.inputs)).toEqual(actual8);
            expect(Record.keys(unrelated.metafile.inputs)).toEqual([
              yield* fs.realPath(file("unrelated.ts")),
            ]);
            expect(
              Array.map(Record.values(first.metafile.outputs), (output) =>
                output.entryPoint !== undefined && output.entryPoint !== ""
                  ? path.basename(output.entryPoint)
                  : "shared",
              ).sort(),
            ).toEqual(["first.ts", "left.ts", "right.ts", "shared"]);
            expect(Record.keys(unrelated.metafile.outputs)).toHaveLength(1);
            expect(
              Array.some(
                Record.keys(first.metafile.outputs),
                (key) => key in unrelated.metafile.outputs,
              ),
            ).toBe(false);
            for (const output of Record.values(first.metafile.outputs)) {
              for (const imported of output.imports) {
                if (imported.external !== true) {
                  expect(first.metafile.outputs).toHaveProperty([
                    path.resolve(path.dirname(entries[0]), imported.path),
                  ]);
                }
              }
            }
            expect(
              Option.getOrUndefined(
                Array.findFirst(
                  Record.values(first.metafile.outputs),
                  (output) =>
                    output.entryPoint === undefined || output.entryPoint === "",
                ),
              ),
            ).toMatchObject({
              imports: expect.arrayContaining([
                expect.objectContaining({
                  path: expect.stringMatching(/[/\\]0\.mjs$/),
                  kind: "dynamic-import",
                }),
                expect.objectContaining({ path: "node:path", external: true }),
              ]),
            });
            expect(
              Bundler.importersOfPackage(first, "node:path", () => true),
            ).toEqual([yield* fs.realPath(file("shared.ts"))]);
            expect(
              Bundler.importersOfPackage(first, "node:os", () => true),
            ).toEqual([]);
            const left = yield* importFixture(first.module.branches, "left");
            const right = yield* importFixture(first.module.branches, "right");
            expect(left.shared).toBe(right.shared);
            const cycle = yield* importFixture(left.cycle, "first");
            expect(cycle.root).toBe(first.module.root);
            expect(first.metafile).toEqual(snapshot);
            expect(repeated.metafile).toEqual(snapshot);
            expect(entries).toEqual([file("first.ts"), file("unrelated.ts")]);
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps evaluation ordered by callers and removes all artifacts when the batch closes",
    () =>
      Effect.gen(function* () {
        const { file, fs, path } = yield* fixture({
          "shared.ts": "export const value = {};",
          "first.ts": 'export { value } from "./shared";',
          "second.ts":
            'export { value } from "./shared"; throw new Error("second evaluated");',
        });
        const artifacts = yield* Bundler.withBatch(
          [file("first.ts"), file("second.ts")],
          Effect.gen(function* () {
            const first = yield* bundleFixture(file("first.ts"));
            const outputs = Record.keys(first.metafile.outputs);
            expect(
              Array.some(outputs, (output) =>
                pipe(path.basename(output), String.startsWith("chunk-")),
              ),
            ).toBe(true);
            for (const output of outputs) {
              const exists = yield* fs.exists(output);
              expect(exists).toBe(true);
            }
            const second = yield* bundleFixture(file("second.ts")).pipe(
              Effect.result,
            );
            expect(Result.isFailure(second)).toBe(true);
            if (Result.isFailure(second)) {
              expect(second.failure.cause).toMatchObject({
                message: "second evaluated",
              });
            }
            return outputs;
          }),
        );
        for (const output of artifacts) {
          const exists = yield* fs.exists(path.dirname(output));
          expect(exists).toBe(false);
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "reports a first-line build error in a TypeScript file at its own column",
    () =>
      Effect.gen(function* () {
        const source = "export const here = import.meta.url; const x = ;";
        const { file } = yield* fixture({ "module.ts": source });
        const error = yield* Effect.flip(
          Bundler.withBatch(
            [file("module.ts")],
            bundleFixture(file("module.ts")),
          ),
        );
        expect(error).toMatchObject({
          _tag: "BundlerError",
          cause: {
            errors: [{ location: { line: 1, column: 47, lineText: source } }],
          },
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "loads a CommonJS file that returns at its top level and reads __dirname",
    () =>
      Effect.gen(function* () {
        const { file, fs, path } = yield* fixture({
          "entry.ts": 'import value from "./value.cjs"; export default value;',
          "value.cjs":
            "if (process.env.CONFECT_SKIP_VALUE) return;\nmodule.exports = __dirname;\n",
        });
        const bundled = yield* Bundler.withBatch(
          [file("entry.ts")],
          bundleFixture(file("entry.ts")),
        );
        const source = yield* fs.realPath(file("value.cjs"));
        expect(bundled.module.default).toBe(path.dirname(source));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "preserves aliases, workspace symlinks, CJS and original source locations",
    () =>
      Effect.gen(function* () {
        const { file, fs, path } = yield* fixture({
          "tsconfig.json": tsconfigContents,
          "package.json": '{ "type": "module" }',
          "pkg/package.json":
            '{ "name": "@fixture/lib", "type": "module", "exports": { ".": { "import": "./index.js" } } }',
          "pkg/index.js": 'export { value } from "./inner";',
          "pkg/inner.js": 'export const value = "workspace";',
          "shared.ts":
            'import { value } from "@fixture/lib"; import cjs from "./value.cjs"; export const data = [value, cjs, import.meta.url, __filename, __dirname];',
          "value.cjs": 'module.exports = require("./local.cjs");',
          "local.cjs": 'module.exports = "commonjs";',
          "first.ts": 'export { data } from "~/shared";',
          "nested/second.ts": 'export { data } from "~/shared";',
        });
        yield* fs.makeDirectory(file("node_modules/@fixture"), {
          recursive: true,
        });
        yield* fs.symlink(file("pkg"), file("node_modules/@fixture/lib"));
        const original = yield* bundleFixture(file("first.ts"));
        const [first, second] = yield* Bundler.withBatch(
          [file("first.ts"), file("nested/second.ts")],
          Effect.all(
            [
              bundleFixture(file("first.ts")),
              bundleFixture(file("nested/second.ts")),
            ],
            { concurrency: 1 },
          ),
        );
        expect(first.module.data).toEqual(original.module.data);
        expect(first.module.data).toBe(second.module.data);
        const source = yield* fs.realPath(file("shared.ts"));
        expect(first.module.data).toEqual([
          "workspace",
          "commonjs",
          pathToFileURL(source).href,
          source,
          path.dirname(source),
        ]);
        expect(
          Bundler.importersOfPackage(first, "@fixture/lib", () => true),
        ).toEqual([source]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "resolves external packages from nested source locations with ESM conditions",
    () =>
      Effect.gen(function* () {
        const { file } = yield* fixture({
          "first.ts":
            'import value from "dependency"; export { shared } from "./shared"; export default value;',
          "nested/second.ts":
            'import value from "dependency"; export { shared } from "../shared"; export default value;',
          "shared.ts": "export const shared = {};",
          "node_modules/dependency/package.json":
            '{ "type": "module", "exports": { "import": "./index.js" } }',
          "node_modules/dependency/index.js": 'export default "root";',
          "nested/node_modules/dependency/package.json":
            '{ "type": "module", "exports": { "import": "./index.js" } }',
          "nested/node_modules/dependency/index.js": 'export default "nested";',
        });
        const originals = yield* Effect.all(
          [
            bundleFixture(file("first.ts")),
            bundleFixture(file("nested/second.ts")),
          ],
          { concurrency: 1 },
        );
        const batch = yield* Bundler.withBatch(
          [file("first.ts"), file("nested/second.ts")],
          Effect.all(
            [
              bundleFixture(file("first.ts")),
              bundleFixture(file("nested/second.ts")),
            ],
            { concurrency: 1 },
          ),
        );
        expect(Array.map(batch, (entry) => entry.module.default)).toEqual(
          Array.map(originals, (entry) => entry.module.default),
        );
        expect(Array.map(batch, (entry) => entry.module.default)).toEqual([
          "root",
          "nested",
        ]);
        expect(batch[0].module.shared).toBe(batch[1].module.shared);
        expect(
          Bundler.importersOfPackage(batch[1], "dependency", () => true),
        ).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the batch when an external import resolves only through CommonJS",
    () =>
      Effect.gen(function* () {
        const { file } = yield* fixture({
          "first.ts": 'export { shared, load } from "./shared";',
          "second.ts": 'export { shared, load } from "./shared";',
          "shared.ts":
            'export const shared = {}; export const load = import("legacy/sub").then(() => "loaded", () => "failed");',
          "node_modules/legacy/package.json":
            '{ "name": "legacy", "main": "index.js" }',
          "node_modules/legacy/index.js": 'module.exports = "main";',
          "node_modules/legacy/sub.js": 'module.exports = "sub";',
        });
        const original = yield* bundleFixture(file("first.ts"));
        const [first, second] = yield* Bundler.withBatch(
          [file("first.ts"), file("second.ts")],
          Effect.all(
            [bundleFixture(file("first.ts")), bundleFixture(file("second.ts"))],
            { concurrency: 1 },
          ),
        );
        expect(first.module.shared).toBe(second.module.shared);
        const batched = yield* Effect.promise(() =>
          Promise.resolve(first.module.load),
        );
        const standalone = yield* Effect.promise(() =>
          Promise.resolve(original.module.load),
        );
        expect(["loaded", "failed"]).toContain(standalone);
        expect(batched).toBe(standalone);
      }).pipe(Effect.scoped),
  );

  it.effect.each(["development", "module-sync", "node-addons"] as const)(
    "preserves the native %s condition when resolving external exports",
    (condition) =>
      Effect.gen(function* () {
        const { file } = yield* fixture({
          "first.ts":
            'export { default } from "conditional"; export { shared } from "./shared";',
          "second.ts":
            'export { default } from "conditional"; export { shared } from "./shared";',
          "shared.ts": "export const shared = {};",
          "node_modules/conditional/package.json": `{ "type": "module", "exports": { "${condition}": "./conditional.js", "default": "./default.js" } }`,
          "node_modules/conditional/conditional.js": `export default "${condition}";`,
          "node_modules/conditional/default.js": 'export default "default";',
        });
        const original = yield* bundleFixture(file("first.ts"));
        const [first, second] = yield* Bundler.withBatch(
          [file("first.ts"), file("second.ts")],
          Effect.all(
            [bundleFixture(file("first.ts")), bundleFixture(file("second.ts"))],
            { concurrency: 1 },
          ),
        );
        expect(first.module.default).toBe(original.module.default);
        expect(first.module.shared).toBe(second.module.shared);
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    { nodeOptions: "", resolved: "node-addons" },
    { nodeOptions: "--conditions=custom", resolved: "custom" },
    { nodeOptions: '-C "custom condition"', resolved: "custom condition" },
    { nodeOptions: "--no-addons", resolved: "default" },
    { nodeOptions: "--no-addons --addons", resolved: "node-addons" },
  ])(
    "shares a build and resolves external exports with NODE_OPTIONS '$nodeOptions'",
    ({ nodeOptions, resolved }) =>
      Effect.gen(function* () {
        const { file } = yield* fixture({
          "first.ts":
            'export { default } from "conditional"; export { shared } from "./shared";',
          "second.ts":
            'export { default } from "conditional"; export { shared } from "./shared";',
          "shared.ts": "export const shared = {};",
          "node_modules/conditional/package.json":
            '{ "type": "module", "exports": { "custom": "./custom.js", "custom condition": "./custom-condition.js", "node-addons": "./node-addons.js", "default": "./default.js" } }',
          "node_modules/conditional/custom.js": 'export default "custom";',
          "node_modules/conditional/custom-condition.js":
            'export default "custom condition";',
          "node_modules/conditional/node-addons.js":
            'export default "node-addons";',
          "node_modules/conditional/default.js": 'export default "default";',
        });
        const services = yield* ConfigProvider.fromUnknown({
          NODE_OPTIONS: nodeOptions,
        }).pipe(ConfigProvider.layer, Layer.build);
        vi.mocked(esbuild.build).mockClear();
        const [first, second] = yield* Bundler.withBatch(
          [file("first.ts"), file("second.ts")],
          Effect.all(
            [bundleFixture(file("first.ts")), bundleFixture(file("second.ts"))],
            { concurrency: 1 },
          ),
        ).pipe(Effect.provideContext(services));
        expect(vi.mocked(esbuild.build)).toHaveBeenCalledTimes(1);
        expect(first.module.default).toBe(resolved);
        expect(first.module.shared).toBe(second.module.shared);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shares one build per tsconfig, compiling each entry under its own",
    () =>
      Effect.gen(function* () {
        const { file } = yield* fixture({
          "tsconfig.json":
            '{ "compilerOptions": { "jsx": "react", "jsxFactory": "rootFactory", "paths": { "~/*": ["./*"] } } }',
          "shared.ts": 'export const value = "root";',
          "factory.ts":
            "export const rootFactory = (tag: string) => `root:${tag}`;",
          "first.tsx":
            'import { rootFactory } from "./factory"; export { value } from "~/shared"; export const element = <div />; export { identity } from "./identity";',
          "third.tsx":
            'import { rootFactory } from "./factory"; export { value } from "~/shared"; export const element = <span />; export { identity } from "./identity";',
          "identity.ts": "export const identity = {};",
          "nested/tsconfig.json":
            '{ "compilerOptions": { "jsx": "react", "jsxFactory": "nestedFactory", "paths": { "~/*": ["./*"] } } }',
          "nested/shared.ts": 'export const value = "nested";',
          "nested/second.tsx":
            'const nestedFactory = (tag: string) => `nested:${tag}`; export { value } from "~/shared"; export const element = <div />;',
        });
        const entries = [
          file("first.tsx"),
          file("nested/second.tsx"),
          file("third.tsx"),
        ];
        vi.mocked(esbuild.build).mockClear();
        const [first, second, third] = yield* Bundler.withBatch(
          entries,
          Effect.forEach(entries, (entry) => bundleFixture(entry), {
            concurrency: 1,
          }),
        );
        expect(vi.mocked(esbuild.build)).toHaveBeenCalledTimes(2);
        expect(
          Array.map([first, second, third], (entry) => [
            entry?.module.value,
            entry?.module.element,
          ]),
        ).toEqual([
          ["root", "root:div"],
          ["nested", "nested:div"],
          ["root", "root:span"],
        ]);
        expect(first?.module.identity).toBe(third?.module.identity);
      }).pipe(Effect.scoped),
  );

  const brokenFiles: ReadonlyArray<{
    readonly name: string;
    readonly files: Readonly<Record<string, string>>;
    readonly located: string;
  }> = [
    {
      name: "an entry",
      files: { "third.ts": "export const value = ;" },
      located: "third.ts",
    },
    {
      name: "a module an entry imports",
      files: {
        "third.ts": 'export { value } from "./lib/broken";',
        "lib/broken.ts": "export const value = ;",
      },
      located: "lib/broken.ts",
    },
  ];
  it.effect.each(brokenFiles)(
    "fails every entry with the shared build's error in $name without building any entry individually",
    ({ files, located }) =>
      Effect.gen(function* () {
        const { file } = yield* fixture({
          "first.ts": 'export const value = "first";',
          "second.ts": 'export const value = "second";',
          "last.ts": 'export const value = "last";',
          ...files,
        });
        const entries = [
          file("first.ts"),
          file("second.ts"),
          file("third.ts"),
          file("last.ts"),
        ];
        vi.mocked(esbuild.build).mockClear();
        const failures = yield* Bundler.withBatch(
          entries,
          Effect.forEach(
            [file("first.ts"), file("last.ts")],
            (entry) => Effect.flip(bundleFixture(entry)),
            { concurrency: 1 },
          ),
        );
        expect(vi.mocked(esbuild.build)).toHaveBeenCalledTimes(1);
        expect(failures).toHaveLength(2);
        for (const failure of failures) {
          expect(failure).toMatchObject({
            _tag: "BundlerError",
            cause: {
              errors: [
                expect.objectContaining({
                  location: expect.objectContaining({ file: located }),
                }),
              ],
            },
          });
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves a dynamically imported package it cannot resolve to Node",
    () =>
      Effect.gen(function* () {
        const { file } = yield* fixture({
          "first.ts": 'export const value = "first";',
          "second.ts": 'export { value } from "./lib/optional";',
          "lib/optional.ts":
            'export const value = await import("not-an-installed-package").then(() => "found", () => "absent");',
        });
        vi.mocked(esbuild.build).mockClear();
        const [first, second] = yield* Bundler.withBatch(
          [file("first.ts"), file("second.ts")],
          Effect.all(
            [bundleFixture(file("first.ts")), bundleFixture(file("second.ts"))],
            { concurrency: 1 },
          ),
        );
        expect(vi.mocked(esbuild.build)).toHaveBeenCalledTimes(1);
        expect(first.module.value).toBe("first");
        expect(second.module.value).toBe("absent");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails the shared build on a statically imported package it cannot resolve",
    () =>
      Effect.gen(function* () {
        const { file } = yield* fixture({
          "first.ts": 'export const value = "first";',
          "second.ts": 'export { value } from "./lib/required";',
          "lib/required.ts":
            'import "not-an-installed-package"; export const value = "found";',
        });
        vi.mocked(esbuild.build).mockClear();
        const failure = yield* Bundler.withBatch(
          [file("first.ts"), file("second.ts")],
          Effect.flip(bundleFixture(file("first.ts"))),
        );
        expect(vi.mocked(esbuild.build)).toHaveBeenCalledTimes(1);
        expect(failure.cause).toMatchObject({
          errors: [
            expect.objectContaining({
              text: 'Could not resolve "not-an-installed-package"',
              location: expect.objectContaining({ file: "lib/required.ts" }),
            }),
          ],
        });
      }).pipe(Effect.scoped),
  );

  it.effect("leaves a required package without a CommonJS entry to Node", () =>
    Effect.gen(function* () {
      const { file } = yield* fixture({
        "entry.ts":
          'export const value = (() => { try { return require("esm-only"); } catch { return "absent"; } })();',
        "node_modules/esm-only/package.json":
          '{"name":"esm-only","exports":{"import":"./index.mjs"}}',
        "node_modules/esm-only/index.mjs": "export default 1;",
      });
      vi.mocked(esbuild.build).mockClear();
      const bundled = yield* Bundler.withBatch(
        [file("entry.ts")],
        bundleFixture(file("entry.ts")),
      );
      expect(vi.mocked(esbuild.build)).toHaveBeenCalledTimes(1);
      expect(bundled.module.value).toBe("absent");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "does not batch custom plugin calls or entries outside the batch",
    () =>
      Effect.gen(function* () {
        const { file } = yield* fixture({
          "first.ts": 'export const value = "first";',
          "second.ts": 'export const value = "second";',
          "outside.ts": 'export const value = "outside";',
        });
        yield* Bundler.withBatch(
          [file("first.ts"), file("second.ts")],
          Effect.gen(function* () {
            const custom = yield* bundleFixture(file("first.ts"), {
              plugins: [
                {
                  name: "replace-entry",
                  setup(build) {
                    build.onLoad({ filter: /first\.ts$/ }, () => ({
                      contents: 'export const value = "custom";',
                      loader: "ts",
                    }));
                  },
                },
              ],
            });
            expect(custom.module.value).toBe("custom");
            expect((yield* bundleFixture(file("first.ts"))).module.value).toBe(
              "first",
            );
            expect(
              (yield* bundleFixture(file("outside.ts"))).module.value,
            ).toBe("outside");
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("recompiles edited dependencies in a fresh batch", () =>
    Effect.gen(function* () {
      const { file, fs } = yield* fixture({
        "shared.ts": 'export const value = "before";',
        "first.ts": 'export { value } from "./shared";',
        "second.ts": 'export { value } from "./shared";',
      });
      const load = () =>
        Bundler.withBatch(
          [file("first.ts"), file("second.ts")],
          bundleFixture(file("first.ts")),
        );
      expect((yield* load()).module.value).toBe("before");
      yield* fs.writeFileString(
        file("shared.ts"),
        'export const value = "after";',
      );
      expect((yield* load()).module.value).toBe("after");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps batch metadata and warnings when real paths differ from esbuild paths",
    () =>
      Effect.gen(function* () {
        const { file, fs, path } = yield* fixture({
          "short/first.ts": 'export { value } from "./shared";',
          "short/second.ts": 'export { value } from "./shared";',
          "short/shared.ts":
            "export const value = { duplicate: 1, duplicate: 2 };",
        });
        yield* fs.copy(file("short"), file("canonical"));
        const messages: Array<unknown> = [];
        const console = yield* Console.Console;
        const bundled = yield* Bundler.withBatch(
          [file("short/first.ts"), file("short/second.ts")],
          bundleFixture(file("short/first.ts")),
        ).pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            realPath: (source) =>
              fs
                .realPath(source)
                .pipe(
                  Effect.map((real) =>
                    real === file("short") ||
                    pipe(real, String.startsWith(file("short") + path.sep))
                      ? file("canonical") +
                        pipe(real, String.slice(file("short").length))
                      : real,
                  ),
                ),
          }),
          Effect.provideService(
            Console.Console,
            Object.assign(Object.create(console), {
              error: (...args: ReadonlyArray<unknown>) => {
                messages.push(...args);
              },
            }),
          ),
        );
        expect(Record.keys(bundled.metafile.inputs).sort()).toEqual(
          [file("canonical/first.ts"), file("canonical/shared.ts")].sort(),
        );
        expect(
          bundled.metafile.inputs[file("canonical/first.ts")]?.imports,
        ).toContainEqual(
          expect.objectContaining({ path: file("canonical/shared.ts") }),
        );
        expect(messages).toHaveLength(1);
        expect(
          Array.join(Array.map(messages, globalThis.String), "\n"),
        ).toContain("Duplicate key");
      }).pipe(Effect.scoped),
  );

  it.effect("logs a batch's warnings once, when it compiles", () =>
    Effect.gen(function* () {
      const { file } = yield* fixture({
        "first.ts": 'export const value = "clean";',
        "second.ts": 'export { default } from "./warning";',
        "warning.ts": "export default { duplicate: 1, duplicate: 2 };",
      });
      const messages: Array<unknown> = [];
      const console = yield* Console.Console;
      yield* Bundler.withBatch(
        [file("first.ts"), file("second.ts")],
        Effect.gen(function* () {
          yield* bundleFixture(file("first.ts"));
          expect(messages).toHaveLength(1);
          yield* bundleFixture(file("second.ts"));
          expect(messages).toHaveLength(1);
          expect(
            Array.join(Array.map(messages, globalThis.String), "\n"),
          ).toContain("Duplicate key");
          expect(
            Array.join(Array.map(messages, globalThis.String), "\n"),
          ).toContain("warning.ts");
        }),
      ).pipe(
        Effect.provideService(
          Console.Console,
          Object.assign(Object.create(console), {
            error: (...args: ReadonlyArray<unknown>) => {
              messages.push(...args);
            },
          }),
        ),
      );
    }).pipe(Effect.scoped),
  );

  it.effect.each(["failure", "interruption"] as const)(
    "cleans temporary chunks on %s",
    (mode) =>
      Effect.gen(function* () {
        const { file, fs } = yield* fixture({
          "first.ts": 'export { value } from "./shared";',
          "second.ts": 'export { value } from "./shared";',
          "shared.ts": "export const value = {};",
        });
        const directories: Array<string> = [];
        const exit = yield* Bundler.withBatch(
          [file("first.ts"), file("second.ts")],
          Effect.gen(function* () {
            yield* bundleFixture(file("first.ts"));
            return yield* mode === "failure"
              ? Effect.fail("failed")
              : Effect.interrupt;
          }),
        ).pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            makeTempDirectoryScoped: (options) =>
              fs.makeTempDirectoryScoped(options).pipe(
                Effect.tap((directory) =>
                  Effect.sync(() => {
                    directories.push(directory);
                  }),
                ),
              ),
          }),
          Effect.exit,
        );
        expect(Exit.isFailure(exit)).toBe(true);
        expect(directories).toHaveLength(1);
        for (const directory of directories) {
          const exists = yield* fs.exists(directory);
          expect(exists).toBe(false);
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "preserves source-relative dynamic require and lazy dynamic imports",
    () =>
      Effect.gen(function* () {
        const { file } = yield* fixture({
          "shared.ts":
            'import { createRequire } from "node:module"; const require = createRequire(import.meta.url); export const load = (name) => require(name); export const probe = { get value() { return load("./value.cjs"); }, get lazy() { return import("./lazy"); } };',
          "value.cjs": 'module.exports = "dynamic";',
          "lazy.ts": 'export default "lazy";',
          "first.ts": 'export { load, probe } from "./shared";',
          "nested/second.ts": 'export { load, probe } from "../shared";',
        });
        const original = yield* bundleFixture(file("first.ts"));
        yield* Bundler.withBatch(
          [file("first.ts"), file("nested/second.ts")],
          Effect.gen(function* () {
            const first = yield* bundleFixture(file("first.ts"));
            const second = yield* bundleFixture(file("nested/second.ts"));
            assert(Predicate.hasProperty(first.module.probe, "value"));
            assert(Predicate.hasProperty(original.module.probe, "value"));
            expect(original.module.probe.value).toBe("dynamic");
            expect(first.module.probe.value).toBe(original.module.probe.value);
            expect(first.module.load).toBe(second.module.load);
            const lazy = yield* importFixture(first.module.probe, "lazy");
            expect(lazy).toMatchObject({ default: "lazy" });
          }),
        );
      }).pipe(Effect.scoped),
  );
});

const conditionsProbe = `import { registerHooks } from "node:module";
const hooks = registerHooks({
  resolve: (specifier, context, nextResolve) => {
    if (specifier !== "confect:conditions-probe") return nextResolve(specifier, context);
    process.stdout.write(JSON.stringify(context.conditions));
    return { url: "node:module", shortCircuit: true };
  },
});
import.meta.resolve("confect:conditions-probe");
hooks.deregister();
`;

layer(NodeServices.layer)("runtimeConditions", (it) => {
  it.effect.each([
    "",
    "--conditions=custom",
    "-C custom",
    "--conditions custom",
    '"--conditions=my cond"',
    '--conditions="my cond"',
    '-C "custom condition"',
    "-C other -C custom",
    "--no-addons",
    "--no-addons=false",
    "--addons",
    "--no-addons --addons",
    "--addons --no-addons",
    "--conditions=custom --no-addons",
    "  --conditions=custom   -C   x  ",
    '--conditions=a"b c"d',
    globalThis.String.raw`--conditions="my\"q"`,
    globalThis.String.raw`--conditions="a\\b"`,
    "--max-old-space-size=4096 --conditions=dev",
    "--require ./preload.cjs -C dev",
    "--enable-source-maps --conditions=development --conditions=react-server",
    '"" --conditions=x',
  ])("reads NODE_OPTIONS %j as Node does", (nodeOptions) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped();
      yield* fs.writeFileString(
        path.join(directory, "probe.mjs"),
        conditionsProbe,
      );
      yield* fs.writeFileString(path.join(directory, "preload.cjs"), "");
      const spawner = yield* ChildProcessSpawner;
      const probe = yield* spawner.spawn(
        ChildProcess.make(
          process.execPath,
          [...process.execArgv, path.join(directory, "probe.mjs")],
          {
            cwd: directory,
            extendEnv: true,
            env: { NODE_OPTIONS: nodeOptions },
          },
        ),
      );
      const output = yield* probe.all.pipe(
        Stream.decodeText(),
        Stream.mkString,
      );
      const exitCode = yield* probe.exitCode;
      assert.strictEqual(exitCode, 0, output);
      const native = yield* Schema.decodeEffect(
        Schema.Array(Schema.String).pipe(Schema.fromJsonString),
      )(output);
      const services = yield* ConfigProvider.fromUnknown({
        NODE_OPTIONS: nodeOptions,
      }).pipe(ConfigProvider.layer, Layer.build);
      const read = yield* Bundler.runtimeConditions().pipe(
        Effect.provideContext(services),
      );
      expect(read).toEqual(native);
    }).pipe(Effect.scoped),
  );
});
