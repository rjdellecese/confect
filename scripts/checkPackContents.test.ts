import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { Assert, Test } from "effect/testing";
import {
  checkPackContents,
  decodePackedFiles,
  packedFiles,
  packProblems,
  publishedPackages,
} from "./checkPackContents";

export default Test.root("checkPackContents")(function* () {
  yield* Test.fn("allows built runtime files and rejects a vacuous pack")(
    () => {
      Assert.equals(
        packProblems(["package.json", "dist/index.js", "dist/index.d.ts"]),
        [],
      );
      Assert.equals(packProblems(["package.json"]), [
        {
          path: "dist/",
          reason: "no build output packed—did this run before `pnpm build`?",
        },
      ]);
    },
  );

  yield* Test.fn(
    "denies every class of unwanted packed file without changing inputs",
  )(() => {
    const files = [
      "dist/index.js",
      "dist/cache.tsbuildinfo",
      "dist/node_modules/x/index.js",
      "coverage/index.html",
      "dist/file.test.ts",
      "dist/file.spec.cjs",
      "dist/__tests__/fixture.js",
      ".env",
      "dist/.env.local",
      ".DS_Store",
      "dist/build.log",
      "tsconfig.json",
      "dist/tsconfig.src.json",
    ];
    const before = [...files];
    Assert.equals(
      Array.map(packProblems(files), ({ path }) => path),
      files.slice(1),
    );
    Assert.equals(files, before);
  });

  yield* Test.test(
    "decodes npm output and rejects malformed or empty responses",
  )(function* () {
    const files = yield* decodePackedFiles(
      "pkg",
      '[{"files":[{"path":"dist/index.js"}]}]',
    );
    Assert.equals(files, ["dist/index.js"]);
    for (const output of ["{", "[]", '[{"files":[{"path":42}]}]']) {
      const error = yield* decodePackedFiles("pkg", output).pipe(Effect.flip);
      Assert.strictEquals(error._tag, "InvalidPackOutput");
      Assert.strictEquals(error.directory, "pkg");
    }
  });

  yield* Test.suite({ label: "checkPackContents", shared: NodeServices.layer })(
    function* () {
      yield* Test.test(
        "discovers only published packages with readable valid manifests",
      )(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({
          prefix: "confect-pack-discovery-",
        });
        for (const [name, manifest] of [
          ["public", "{}"],
          ["private", '{"private":true}'],
          ["invalid", "{"],
          ["missing", undefined],
        ] as const) {
          const directory = path.join(root, name);
          yield* fs.makeDirectory(directory);
          if (manifest !== undefined) {
            yield* fs.writeFileString(
              path.join(directory, "package.json"),
              manifest,
            );
          }
        }
        yield* fs.writeFileString(
          path.join(root, "not-a-directory"),
          "ignored",
        );
        const packages = yield* publishedPackages(root);
        Assert.equals(packages, [path.join(root, "public")]);
      });

      yield* Test.test({
        label:
          "checks real npm dry runs and aggregates failures across packages",
        timeout: 20_000,
      })(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({
          prefix: "confect-pack-check-",
        });
        for (const name of ["one", "two"]) {
          const directory = path.join(root, name);
          yield* fs.makeDirectory(path.join(directory, "dist"), {
            recursive: true,
          });
          yield* fs.writeFileString(
            path.join(directory, "package.json"),
            `{"name":"${name}","version":"1.0.0","files":["dist"]}`,
          );
          yield* fs.writeFileString(
            path.join(directory, "dist", "index.js"),
            "export {};\n",
          );
        }
        yield* checkPackContents(root);
        yield* fs.writeFileString(
          path.join(root, "one", "dist", "cache.tsbuildinfo"),
          "cache",
        );
        yield* fs.remove(path.join(root, "two", "dist"), { recursive: true });
        const error = yield* checkPackContents(root).pipe(Effect.flip);
        Assert.hasTag(error, "InvalidPackContents");
        Assert.strictEquals(error.packages.length, 2);
        Assert.equals(
          Array.flatMap(error.packages, ({ problems }) =>
            Array.map(problems, (problem) => problem.path),
          ).sort(),
          ["dist/", "dist/cache.tsbuildinfo"],
        );
        yield* fs.writeFileString(path.join(root, "one", "package.json"), "{");
        const packError = yield* packedFiles(path.join(root, "one")).pipe(
          Effect.flip,
        );
        Assert.strictEquals(packError._tag, "NpmPackError");
      });
    },
  );
});
