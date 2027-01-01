import * as Formatter from "effect/Formatter";
import * as EsbuildSpy from "./EsbuildSpy";
import { execArgv } from "./execArgv";
import assert from "node:assert/strict";
import { Assert, Spy, Test } from "effect/testing";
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

const bundleFixture = Effect.fnUntraced(function* (
  ...args: Parameters<typeof Bundler.bundle>
) {
  const { module, metafile } = yield* Bundler.bundle(...args);
  Assert.ok(Predicate.isObject(module));
  return { module, metafile };
});

const importFixture = Effect.fnUntraced(function* (
  module: unknown,
  name: string,
) {
  Assert.ok(Predicate.hasProperty(module, name));
  const loaded = yield* Effect.promise(() => Promise.resolve(module[name]));
  Assert.ok(Predicate.isObject(loaded));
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

export default Test.root("Bundler")(function* () {
  yield* Test.suite({ label: "bundle", shared: BundlerLayer })(function* () {
    yield* Test.test(
      "bundles imports that resolve through tsconfig path aliases (regression for 9.0.0-next.4)",
    )(function* () {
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
      Assert.strictEquals(bundled.module.default, "bundled");
    });

    yield* Test.test(
      "bundles first-party workspace deps whose dist uses extensionless relative imports",
    )(function* () {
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
      Assert.strictEquals(bundled.module.default, "bundled");
    });

    yield* Test.test(
      "bundles first-party workspace deps whose exports declare only the import condition",
    )(function* () {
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
      Assert.strictEquals(bundled.module.default, "bundled");
    });

    yield* Test.test("keeps true third-party node_modules deps external")(
      function* () {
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
        Assert.strictEquals(bundled.module.default, 2);
      },
    );

    yield* Test.test(
      "rewrites import.meta.url inside the bundle to the original source path",
    )(function* () {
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
      Assert.strictEquals(
        bundled.module.default,
        pathToFileURL(realEntry).href,
      );
    });
  });

  yield* Test.suite({ label: "importersOfPackage", shared: BundlerLayer })(
    function* () {
      // The two shapes `@confect/server` takes in the wild: externalized in a
      // published install, bundled in this monorepo (a symlinked workspace dep whose
      // realpath is outside `node_modules`). Matching on the resolved path would
      // only ever catch one of them, so the lookup reads the original specifier.
      yield* Test.test("finds an importer of an externalized package")(
        function* () {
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

          assert.deepStrictEqual(
            Bundler.importersOfPackage(bundled, "effect", () => true),
            [yield* fs.realPath(entry)],
          );
        },
      );

      yield* Test.test("finds an importer of a bundled workspace package")(
        function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const tempDir = yield* fs.makeTempDirectoryScoped();

          const pkgDir = path.join(tempDir, "pkg");
          yield* fs.makeDirectory(path.join(pkgDir, "dist"), {
            recursive: true,
          });
          yield* fs.writeFileString(
            path.join(pkgDir, "package.json"),
            `{ "name": "@scope/lib", "type": "module", "exports": { ".": "./dist/index.js" } }\n`,
          );
          yield* fs.writeFileString(
            path.join(pkgDir, "dist", "index.js"),
            `export const value = "bundled";\n`,
          );

          yield* fs.makeDirectory(
            path.join(tempDir, "node_modules", "@scope"),
            {
              recursive: true,
            },
          );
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
          assert.deepStrictEqual(actual, [yield* fs.realPath(entry)]);
        },
      );

      yield* Test.test(
        "matches subpath imports and honours the `where` filter",
      )(function* () {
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

        assert.deepStrictEqual(
          Bundler.importersOfPackage(bundled, "effect", () => true),
          [realSibling],
        );
        assert.deepStrictEqual(
          Bundler.importersOfPackage(
            bundled,
            "effect",
            (absolutePath) => absolutePath !== realSibling,
          ),
          [],
        );
      });
    },
  );

  yield* Test.suite({ label: "check", shared: BundlerLayer })(function* () {
    for (const mode of ["individual", "shared"] as const) {
      yield* Test.test(
        `checks aliases and dependencies without executing them in ${mode} builds`,
      )(function* () {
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
        Assert.strictEquals(actual2.length, 3);
        yield* fs.writeFileString(
          file("src/dependency.ts"),
          "export default ;",
        );
        const failed = yield* Effect.result(checked);
        Assert.hasTag(failed, "Failure");
        Assert.hasTag(failed.failure, "BundlerError");
        Assert.hasProperty(failed.failure.cause, "errors");
        Assert.isArray(failed.failure.cause.errors);
        const actual3 = yield* fs.readDirectory(directory);
        Assert.strictEquals(actual3.length, 3);
      });
    }
  });

  yield* Test.suite({ label: "bundleWorkspacePlugin", shared: BundlerLayer })(
    function* () {
      yield* Test.test("shares real paths only until the next rebuild")(
        function* () {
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
          const realPath = Spy.make<typeof fs.realPath>(fs.realPath);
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
          Assert.strictEquals(Spy.calls(realPath).length, 1);
          yield* rebuild;
          Assert.strictEquals(Spy.calls(realPath).length, 2);
          yield* fs.remove(link);
          yield* fs.symlink(file("second"), link);
          const result = yield* rebuild;
          Assert.includes(result.outputFiles[0].text, "second");
          Assert.strictEquals(Spy.calls(realPath).length, 3);
        },
      );
    },
  );

  yield* Test.suite({ label: "withBatch", shared: BundlerLayer })(function* () {
    yield* Test.test(
      "retries failed real paths and shares successful ones across entries",
    )(function* () {
      const { file, fs, path } = yield* fixture({
        "node_modules/shared/index.js": "export default 1;",
        "first.ts": 'import "shared"; import "./middle";',
        "middle.ts": 'import "shared"; import "./last";',
        "last.ts": 'import "shared";',
        "second.ts": 'import "shared";',
      });
      const shared = file("node_modules/shared/index.js");
      let first = true;
      const lookup = Spy.make<typeof fs.realPath>((source) => {
        if (!first) {
          return fs.realPath(source);
        }
        first = false;
        return fs.realPath(file("missing"));
      });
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
      Assert.strictEquals(Spy.calls(lookup).length, 2);
    });

    yield* Test.test(
      "uses native node conditions for inherited package aliases",
    )(function* () {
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
      Assert.strictEquals(
        (yield* bundleFixture(entry)).module.value,
        "native-node",
      );
      Assert.strictEquals(
        (yield* Bundler.withBatch([entry], bundleFixture(entry))).module.value,
        "native-node",
      );
    });

    yield* Test.test(
      "preserves local aliases when a missing relative base only produces a warning",
    )(function* () {
      const { file } = yield* fixture({
        "tsconfig.json":
          '{"extends":"./missing.json","compilerOptions":{"paths":{"alias":["./value.ts"]}}}',
        "value.ts": 'export const value = "local";',
        "entry.ts": 'export { value } from "alias";',
      });
      const entry = file("entry.ts");
      Assert.strictEquals((yield* bundleFixture(entry)).module.value, "local");
      Assert.strictEquals(
        (yield* Bundler.withBatch([entry], bundleFixture(entry))).module.value,
        "local",
      );
    });

    yield* Test.test(
      "keeps entry-specific inherited transforms for a shared source",
    )(function* () {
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
      Assert.equals(
        Array.map(bundled, (result) => result.module.value),
        ["assigned", "defined"],
      );
    });

    yield* Test.test(
      "does not discover imported nested configuration when the entry has none",
    )(function* () {
      const { file } = yield* fixture({
        "entry.ts": 'export { value } from "./nested/shared";',
        "nested/tsconfig.json": '{"extends":',
        "nested/shared.ts": "export const value = 1;",
      });
      Assert.strictEquals(
        (yield* bundleFixture(file("entry.ts"))).module.value,
        1,
      );
      Assert.strictEquals(
        (yield* Bundler.withBatch(
          [file("entry.ts")],
          bundleFixture(file("entry.ts")),
        )).module.value,
        1,
      );
    });

    for (const { name, manifest } of [
      { name: "absent exports", manifest: '{"tsconfig":"base.json"}' },
      {
        name: "null exports",
        manifest: '{"exports":null,"main":"index.js","tsconfig":"base.json"}',
      },
    ]) {
      yield* Test.test(
        `uses inherited package configuration with ${name} for individual and shared bundles`,
      )(function* () {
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
        Assert.strictEquals(
          (yield* bundleFixture(entry)).module.default,
          "inherited",
        );
        Assert.strictEquals(
          (yield* Bundler.withBatch([entry], bundleFixture(entry))).module
            .default,
          "inherited",
        );
      });
    }

    yield* Test.test(
      "preserves native self-reference conditions in individual and batch builds, with and without NODE_OPTIONS conditions",
    )(function* () {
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
        Assert.equals(bundled.module.values, ["import", "require", "external"]);
        Assert.equals(
          Bundler.importersOfPackage(
            bundled,
            "@fixture/backend.v1",
            () => true,
          ),
          [file("shared.ts")],
        );
        Assert.defined(bundled.metafile.inputs[file("leaf.ts")]);
        Assert.strictEquals(
          Array.some(Record.keys(bundled.metafile.inputs), (input) =>
            pipe(input, String.includes("node_modules")),
          ),
          false,
        );
      }
      Assert.strictEquals(first.module.shared, second.module.shared);
    });

    yield* Test.test("does not diagnose unused or successful batches")(
      function* () {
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
        Assert.equals(events, []);
      },
    );

    yield* Test.test(
      "keeps canonical metadata through source and temporary symlinks",
    )(function* () {
      const { file, fs, path, directory } = yield* fixture({
        "source/first.ts": 'export { shared } from "./shared";',
        "source/second.ts":
          'export { shared } from "./shared"; export { default } from "./warning";',
        "source/shared.ts":
          'export { default as value } from "dependency"; export const shared = {};',
        "source/warning.ts": "export default { duplicate: 1, duplicate: 2 };",
        "source/node_modules/dependency/package.json":
          '{ "type": "module", "exports": "./index.js" }',
        "source/node_modules/dependency/index.js": 'export default "external";',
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
          Assert.strictEquals(messages.length, 1);
          const second = yield* bundleFixture(entries[1]);
          Assert.strictEquals(first.module.shared, second.module.shared);
          Assert.equals(
            Record.keys(first.metafile.inputs).sort(),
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
          Assert.strictEquals(actual4, true);
          Assert.equals(
            Bundler.importersOfPackage(first, "dependency", () => true),
            [yield* fs.realPath(file("source/shared.ts"))],
          );
          Assert.strictEquals(messages.length, 1);
          Assert.includes(
            Array.join(Array.map(messages, globalThis.String), "\n"),
            "warning.ts",
          );
          const artifacts = Record.keys(second.metafile.outputs);
          Assert.greaterThan(artifacts.length, 1);
          for (const output of artifacts) {
            const canonical = yield* fs.realPath(output);
            Assert.strictEquals(output, canonical);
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
        Assert.strictEquals(exists, false);
      }
    });

    yield* Test.test("reuses an enclosing batch for a nested subset")(
      function* () {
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
            Assert.strictEquals(first.module.shared, second.module.shared);
          }),
        );
      },
    );

    yield* Test.test(
      "does not touch unused entries and preserves the inner error",
    )(function* () {
      const actual5 = yield* Bundler.withBatch(
        ["/missing/entry.ts"],
        Effect.succeed(42),
      );
      Assert.strictEquals(actual5, 42);
      const failure = yield* Bundler.withBatch(
        ["/missing/entry.ts"],
        Effect.fail("inner failure"),
      ).pipe(Effect.result);
      Assert.equals(failure, Result.fail("inner failure"));
    });

    yield* Test.test(
      "shares dependency evaluation across concurrent callers and isolates each input graph",
    )(function* () {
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
      Assert.strictEquals(first.module.state, second.module.state);
      Assert.ok(typeof first.module.count === "number");
      Assert.ok(typeof second.module.count === "number");
      Assert.equals(
        [first.module.count, second.module.count].sort(Number.Order),
        [1, 2],
      );
      Assert.equals(
        Record.keys(first.metafile.inputs).sort(),
        [
          yield* fs.realPath(file("first.ts")),
          yield* fs.realPath(file("shared.ts")),
        ].sort(),
      );
      Assert.equals(
        Bundler.importersOfPackage(first, "node:os", () => true),
        [],
      );
      Assert.equals(
        Bundler.importersOfPackage(second, "node:os", () => true),
        [yield* fs.realPath(file("nested/server.ts"))],
      );
      const actual6 = yield* Bundler.directlyImports(
        first,
        file("first.ts"),
        file("shared.ts"),
      );
      Assert.strictEquals(actual6, true);
      const actual7 = yield* Bundler.directlyImports(
        first,
        file("first.ts"),
        file("nested/server.ts"),
      );
      Assert.strictEquals(actual7, false);
    });

    yield* Test.test(
      "traverses cyclic diamond input and output graphs without including unrelated entries",
    )(function* () {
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
          Assert.equals(Record.keys(first.metafile.inputs), actual8);
          Assert.equals(Record.keys(unrelated.metafile.inputs), [
            yield* fs.realPath(file("unrelated.ts")),
          ]);
          Assert.equals(
            Array.map(Record.values(first.metafile.outputs), (output) =>
              output.entryPoint !== undefined && output.entryPoint !== ""
                ? path.basename(output.entryPoint)
                : "shared",
            ).sort(),
            ["first.ts", "left.ts", "right.ts", "shared"],
          );
          Assert.strictEquals(
            Record.keys(unrelated.metafile.outputs).length,
            1,
          );
          Assert.strictEquals(
            Array.some(
              Record.keys(first.metafile.outputs),
              (key) => key in unrelated.metafile.outputs,
            ),
            false,
          );
          for (const output of Record.values(first.metafile.outputs)) {
            for (const imported of output.imports) {
              if (imported.external !== true) {
                Assert.hasProperty(
                  first.metafile.outputs,
                  path.resolve(path.dirname(entries[0]), imported.path),
                );
              }
            }
          }
          const shared = Option.getOrUndefined(
            Array.findFirst(
              Record.values(first.metafile.outputs),
              (output) =>
                output.entryPoint === undefined || output.entryPoint === "",
            ),
          );
          Assert.defined(shared);
          Assert.someSatisfy(
            shared.imports,
            (entry) =>
              entry.kind === "dynamic-import" &&
              /[/\\]0\.mjs$/.test(entry.path),
          );
          Assert.someSatisfy(
            shared.imports,
            (entry) => entry.path === "node:path" && entry.external === true,
          );
          Assert.equals(
            Bundler.importersOfPackage(first, "node:path", () => true),
            [yield* fs.realPath(file("shared.ts"))],
          );
          Assert.equals(
            Bundler.importersOfPackage(first, "node:os", () => true),
            [],
          );
          const left = yield* importFixture(first.module.branches, "left");
          const right = yield* importFixture(first.module.branches, "right");
          Assert.strictEquals(left.shared, right.shared);
          const cycle = yield* importFixture(left.cycle, "first");
          Assert.strictEquals(cycle.root, first.module.root);
          Assert.equals(first.metafile, snapshot);
          Assert.equals(repeated.metafile, snapshot);
          Assert.equals(entries, [file("first.ts"), file("unrelated.ts")]);
        }),
      );
    });

    yield* Test.test(
      "keeps evaluation ordered by callers and removes all artifacts when the batch closes",
    )(function* () {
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
          Assert.strictEquals(
            Array.some(outputs, (output) =>
              pipe(path.basename(output), String.startsWith("chunk-")),
            ),
            true,
          );
          for (const output of outputs) {
            const exists = yield* fs.exists(output);
            Assert.strictEquals(exists, true);
          }
          const second = yield* bundleFixture(file("second.ts")).pipe(
            Effect.result,
          );
          Assert.strictEquals(Result.isFailure(second), true);
          if (Result.isFailure(second)) {
            Assert.propertyEquals(
              second.failure.cause,
              "message",
              "second evaluated",
            );
          }
          return outputs;
        }),
      );
      for (const output of artifacts) {
        const exists = yield* fs.exists(path.dirname(output));
        Assert.strictEquals(exists, false);
      }
    });

    yield* Test.test(
      "reports a first-line build error in a TypeScript file at its own column",
    )(function* () {
      const source = "export const here = import.meta.url; const x = ;";
      const { file } = yield* fixture({ "module.ts": source });
      const error = yield* Effect.flip(
        Bundler.withBatch(
          [file("module.ts")],
          bundleFixture(file("module.ts")),
        ),
      );
      Assert.hasProperty(error.cause, "errors");
      Assert.isArray(error.cause.errors);
      Assert.strictEquals(error.cause.errors.length, 1);
      Assert.hasTag(error, "BundlerError");
      assert.partialDeepStrictEqual(error.cause.errors, [
        { location: { line: 1, column: 47, lineText: source } },
      ]);
    });

    yield* Test.test(
      "loads a CommonJS file that returns at its top level and reads __dirname",
    )(function* () {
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
      Assert.strictEquals(bundled.module.default, path.dirname(source));
    });

    yield* Test.test(
      "preserves aliases, workspace symlinks, CJS and original source locations",
    )(function* () {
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
      Assert.equals(first.module.data, original.module.data);
      Assert.strictEquals(first.module.data, second.module.data);
      const source = yield* fs.realPath(file("shared.ts"));
      Assert.equals(first.module.data, [
        "workspace",
        "commonjs",
        pathToFileURL(source).href,
        source,
        path.dirname(source),
      ]);
      Assert.equals(
        Bundler.importersOfPackage(first, "@fixture/lib", () => true),
        [source],
      );
    });

    yield* Test.test(
      "resolves external packages from nested source locations with ESM conditions",
    )(function* () {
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
      Assert.equals(
        Array.map(batch, (entry) => entry.module.default),
        Array.map(originals, (entry) => entry.module.default),
      );
      Assert.equals(
        Array.map(batch, (entry) => entry.module.default),
        ["root", "nested"],
      );
      Assert.strictEquals(batch[0].module.shared, batch[1].module.shared);
      Assert.strictEquals(
        Bundler.importersOfPackage(batch[1], "dependency", () => true).length,
        1,
      );
    });

    yield* Test.test(
      "keeps the batch when an external import resolves only through CommonJS",
    )(function* () {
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
      Assert.strictEquals(first.module.shared, second.module.shared);
      const batched = yield* Effect.promise(() =>
        Promise.resolve(first.module.load),
      );
      const standalone = yield* Effect.promise(() =>
        Promise.resolve(original.module.load),
      );
      Assert.contains(["loaded", "failed"], standalone);
      Assert.strictEquals(batched, standalone);
    });

    for (const condition of [
      "development",
      "module-sync",
      "node-addons",
    ] as const) {
      yield* Test.test(
        `preserves the native ${condition} condition when resolving external exports`,
      )(function* () {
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
        Assert.strictEquals(first.module.default, original.module.default);
        Assert.strictEquals(first.module.shared, second.module.shared);
      });
    }

    for (const { nodeOptions, resolved } of [
      { nodeOptions: "", resolved: "node-addons" },
      { nodeOptions: "--conditions=custom", resolved: "custom" },
      { nodeOptions: '-C "custom condition"', resolved: "custom condition" },
      { nodeOptions: "--no-addons", resolved: "default" },
      { nodeOptions: "--no-addons --addons", resolved: "node-addons" },
    ]) {
      yield* Test.test(
        `shares a build and resolves external exports with NODE_OPTIONS '${nodeOptions}'`,
      )(function* () {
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
        const build = yield* EsbuildSpy.observeBuild();
        const [first, second] = yield* Bundler.withBatch(
          [file("first.ts"), file("second.ts")],
          Effect.all(
            [bundleFixture(file("first.ts")), bundleFixture(file("second.ts"))],
            { concurrency: 1 },
          ),
        ).pipe(Effect.provideContext(services));
        Assert.strictEquals(Spy.calls(build).length, 1);
        Assert.strictEquals(first.module.default, resolved);
        Assert.strictEquals(first.module.shared, second.module.shared);
      });
    }

    yield* Test.test(
      "shares one build per tsconfig, compiling each entry under its own",
    )(function* () {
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
      const build = yield* EsbuildSpy.observeBuild();
      const [first, second, third] = yield* Bundler.withBatch(
        entries,
        Effect.forEach(entries, (entry) => bundleFixture(entry), {
          concurrency: 1,
        }),
      );
      Assert.strictEquals(Spy.calls(build).length, 2);
      Assert.equals(
        Array.map([first, second, third], (entry) => [
          entry?.module.value,
          entry?.module.element,
        ]),
        [
          ["root", "root:div"],
          ["nested", "nested:div"],
          ["root", "root:span"],
        ],
      );
      Assert.strictEquals(first?.module.identity, third?.module.identity);
    });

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
    for (const { name, files, located } of brokenFiles) {
      yield* Test.test(
        `fails every entry with the shared build's error in ${name} without building any entry individually`,
      )(function* () {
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
        const build = yield* EsbuildSpy.observeBuild();
        const failures = yield* Bundler.withBatch(
          entries,
          Effect.forEach(
            [file("first.ts"), file("last.ts")],
            (entry) => Effect.flip(bundleFixture(entry)),
            { concurrency: 1 },
          ),
        );
        Assert.strictEquals(Spy.calls(build).length, 1);
        Assert.strictEquals(failures.length, 2);
        for (const failure of failures) {
          Assert.hasProperty(failure.cause, "errors");
          Assert.isArray(failure.cause.errors);
          Assert.strictEquals(failure.cause.errors.length, 1);
          Assert.hasTag(failure, "BundlerError");
          assert.partialDeepStrictEqual(failure.cause.errors, [
            {
              location: { file: located },
            },
          ]);
        }
      });
    }

    yield* Test.test(
      "leaves a dynamically imported package it cannot resolve to Node",
    )(function* () {
      const { file } = yield* fixture({
        "first.ts": 'export const value = "first";',
        "second.ts": 'export { value } from "./lib/optional";',
        "lib/optional.ts":
          'export const value = await import("not-an-installed-package").then(() => "found", () => "absent");',
      });
      const build = yield* EsbuildSpy.observeBuild();
      const [first, second] = yield* Bundler.withBatch(
        [file("first.ts"), file("second.ts")],
        Effect.all(
          [bundleFixture(file("first.ts")), bundleFixture(file("second.ts"))],
          { concurrency: 1 },
        ),
      );
      Assert.strictEquals(Spy.calls(build).length, 1);
      Assert.strictEquals(first.module.value, "first");
      Assert.strictEquals(second.module.value, "absent");
    });

    yield* Test.test(
      "fails the shared build on a statically imported package it cannot resolve",
    )(function* () {
      const { file } = yield* fixture({
        "first.ts": 'export const value = "first";',
        "second.ts": 'export { value } from "./lib/required";',
        "lib/required.ts":
          'import "not-an-installed-package"; export const value = "found";',
      });
      const build = yield* EsbuildSpy.observeBuild();
      const failure = yield* Bundler.withBatch(
        [file("first.ts"), file("second.ts")],
        Effect.flip(bundleFixture(file("first.ts"))),
      );
      Assert.strictEquals(Spy.calls(build).length, 1);
      Assert.hasProperty(failure.cause, "errors");
      Assert.isArray(failure.cause.errors);
      Assert.strictEquals(failure.cause.errors.length, 1);
      assert.partialDeepStrictEqual(failure.cause.errors, [
        {
          text: 'Could not resolve "not-an-installed-package"',
          location: { file: "lib/required.ts" },
        },
      ]);
    });

    yield* Test.test(
      "leaves a required package without a CommonJS entry to Node",
    )(function* () {
      const { file } = yield* fixture({
        "entry.ts":
          'export const value = (() => { try { return require("esm-only"); } catch { return "absent"; } })();',
        "node_modules/esm-only/package.json":
          '{"name":"esm-only","exports":{"import":"./index.mjs"}}',
        "node_modules/esm-only/index.mjs": "export default 1;",
      });
      const build = yield* EsbuildSpy.observeBuild();
      const bundled = yield* Bundler.withBatch(
        [file("entry.ts")],
        bundleFixture(file("entry.ts")),
      );
      Assert.strictEquals(Spy.calls(build).length, 1);
      Assert.strictEquals(bundled.module.value, "absent");
    });

    yield* Test.test(
      "does not batch custom plugin calls or entries outside the batch",
    )(function* () {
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
          Assert.strictEquals(custom.module.value, "custom");
          Assert.strictEquals(
            (yield* bundleFixture(file("first.ts"))).module.value,
            "first",
          );
          Assert.strictEquals(
            (yield* bundleFixture(file("outside.ts"))).module.value,
            "outside",
          );
        }),
      );
    });

    yield* Test.test("recompiles edited dependencies in a fresh batch")(
      function* () {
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
        Assert.strictEquals((yield* load()).module.value, "before");
        yield* fs.writeFileString(
          file("shared.ts"),
          'export const value = "after";',
        );
        Assert.strictEquals((yield* load()).module.value, "after");
      },
    );

    yield* Test.test(
      "keeps batch metadata and warnings when real paths differ from esbuild paths",
    )(function* () {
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
      Assert.equals(
        Record.keys(bundled.metafile.inputs).sort(),
        [file("canonical/first.ts"), file("canonical/shared.ts")].sort(),
      );
      Assert.someSatisfy(
        bundled.metafile.inputs[file("canonical/first.ts")]?.imports ?? [],
        (entry) => entry.path === file("canonical/shared.ts"),
      );
      Assert.strictEquals(messages.length, 1);
      Assert.includes(
        Array.join(Array.map(messages, globalThis.String), "\n"),
        "Duplicate key",
      );
    });

    yield* Test.test("logs a batch's warnings once, when it compiles")(
      function* () {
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
            Assert.strictEquals(messages.length, 1);
            yield* bundleFixture(file("second.ts"));
            Assert.strictEquals(messages.length, 1);
            Assert.includes(
              Array.join(Array.map(messages, globalThis.String), "\n"),
              "Duplicate key",
            );
            Assert.includes(
              Array.join(Array.map(messages, globalThis.String), "\n"),
              "warning.ts",
            );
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
      },
    );

    for (const mode of ["failure", "interruption"] as const) {
      yield* Test.test(`cleans temporary chunks on ${mode}`)(function* () {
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
        Assert.strictEquals(Exit.isFailure(exit), true);
        Assert.strictEquals(directories.length, 1);
        for (const directory of directories) {
          const exists = yield* fs.exists(directory);
          Assert.strictEquals(exists, false);
        }
      });
    }

    yield* Test.test(
      "preserves source-relative dynamic require and lazy dynamic imports",
    )(function* () {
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
          Assert.ok(Predicate.hasProperty(first.module.probe, "value"));
          Assert.ok(Predicate.hasProperty(original.module.probe, "value"));
          Assert.strictEquals(original.module.probe.value, "dynamic");
          Assert.strictEquals(
            first.module.probe.value,
            original.module.probe.value,
          );
          Assert.strictEquals(first.module.load, second.module.load);
          const lazy = yield* importFixture(first.module.probe, "lazy");
          Assert.propertyEquals(lazy, "default", "lazy");
        }),
      );
    });
  });

  yield* Test.suite({ label: "runtimeConditions", shared: NodeServices.layer })(
    function* () {
      for (const nodeOptions of [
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
      ]) {
        yield* Test.test(
          `reads NODE_OPTIONS ${Formatter.format(nodeOptions)} as Node does`,
        )(function* () {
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
              [...execArgv, path.join(directory, "probe.mjs")],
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
          Assert.strictEquals(exitCode, 0, output);
          const native = yield* Schema.decodeEffect(
            Schema.Array(Schema.String).pipe(Schema.fromJsonString),
          )(output);
          const services = yield* ConfigProvider.fromUnknown({
            NODE_OPTIONS: nodeOptions,
          }).pipe(ConfigProvider.layer, Layer.build);
          const read = yield* Bundler.runtimeConditions().pipe(
            Effect.provideContext(services),
          );
          Assert.equals(read, native);
        });
      }
    },
  );
});
