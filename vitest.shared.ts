import { availableParallelism } from "node:os";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { configDefaults, defineConfig } from "vitest/config";
import { coverage } from "./vitest.coverage";

const PackageManifest = Schema.fromJsonString(
  Schema.Struct({ name: Schema.String }),
);

// Tests import the public package specifiers (`@confect/core/Ref`, …); alias
// them to source so tests exercise `src/` directly instead of built `dist/`.
//
// Discover the workspace packages instead of listing them, so the alias set
// can't go stale as packages are added or removed. A `src/index.ts` is what
// marks a directory as an aliasable package; its specifier comes from the
// package's own `name`.
const discoverPackageAliases = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const packagesDir = path.resolve(import.meta.dirname, "packages");
  const entries = yield* fs.readDirectory(packagesDir);

  return yield* Effect.forEach(
    entries,
    (entry) =>
      Effect.gen(function* () {
        const srcDir = path.join(packagesDir, entry, "src");

        if (!(yield* fs.exists(path.join(srcDir, "index.ts")))) {
          return [];
        }

        const contents = yield* fs.readFileString(
          path.join(packagesDir, entry, "package.json"),
        );
        const { name } = yield* Schema.decodeEffect(PackageManifest)(contents);

        return [
          {
            find: new RegExp(`^${name}$`),
            replacement: path.join(srcDir, "index.ts"),
          },
          {
            find: new RegExp(`^${name}/(.*)$`),
            replacement: path.join(srcDir, "$1"),
          },
        ];
      }),
    { concurrency: 1 },
  ).pipe(Effect.map(Array.flatten));
});

const packageAliases = await discoverPackageAliases.pipe(
  Effect.provide(NodeServices.layer),
  Effect.runPromise,
);

export default defineConfig({
  resolve: {
    alias: packageAliases,
  },
  test: {
    maxWorkers: availableParallelism() === 2 ? 3 : "100%",
    pool: "vmForks",
    exclude: [...configDefaults.exclude, "**/*.spec.ts"],
    typecheck: {
      checker: "tsrs",
      enabled: true,
      include: ["test/**/*.test.ts"],
    },
    coverage,
  },
});
