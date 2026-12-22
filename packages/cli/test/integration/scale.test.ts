import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";

const rootNames = Array.makeBy(600, (index) => `root${index}`);
const siblingNames = Array.makeBy(300, (index) => `branch${index}`);
const leafNames = Array.makeBy(100, (index) => `leaf${index}`);
const leafDirectory = "root599/branch299/region/district/street/building/floor";

const groupFactory = `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";

export const makeGroup = <GroupPath extends string>(groupPath: GroupPath) =>
  GroupSpec.make().addFunction(FunctionSpec.publicQuery({
    name: "find",
    args: () => ({ key: Schema.String, archived: Schema.optionalKey(Schema.Boolean) }),
    returns: () => Schema.Literal(groupPath),
    error: () => Schema.Literal("Missing"),
  }));
`;

const writeGroups = Effect.fn("writeGroups")(function* (packageRoot: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const confectDirectory = path.join(packageRoot, "confect");
  yield* fileSystem.makeDirectory(path.join(confectDirectory, leafDirectory), {
    recursive: true,
  });
  yield* fileSystem.writeFileString(
    path.join(confectDirectory, "groups.ts"),
    groupFactory,
  );
  const groupPaths = [
    ...rootNames,
    ...Array.map(siblingNames, (name) => `root599/${name}`),
    ...Array.map(leafNames, (name) => `${leafDirectory}/${name}`),
  ];
  const writeGroup = (groupPath: string) =>
    Effect.gen(function* () {
      const segments = String.split(groupPath, "/");
      const groupName = Array.lastNonEmpty(segments);
      const prefix =
        segments.length === 1
          ? "./"
          : String.repeat("../", segments.length - 1);
      const groupFile = path.join(confectDirectory, groupPath);
      yield* fileSystem.writeFileString(
        `${groupFile}.spec.ts`,
        `import { makeGroup } from "${prefix}groups";
export default makeGroup("${groupPath}");
`,
      );
      yield* fileSystem.writeFileString(
        `${groupFile}.impl.ts`,
        `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "${prefix}_generated/server";
import groupSpec from "./${groupName}.spec";

export default GroupImpl.make(groupSpec).pipe(
  Layer.provide(FunctionImpl.make(groupSpec, "find", () => Effect.succeed("${groupPath}"))),
  GroupImpl.finalize,
);
`,
      );
    });
  yield* Effect.forEach(groupPaths, writeGroup, {
    concurrency: 16,
    discard: true,
  });
});

const nameUnion = (names: ReadonlyArray<string>) =>
  Array.join(
    Array.map(names, (name) => `"${name}"`),
    " | ",
  );

const declarationConsumer = `import type { Ref } from "@confect/core";
import type { Equals } from "effect/Types";
import type refs from "./types/confect/_generated/refs";

type Check<Condition extends true> = Condition;
type Roots = typeof refs.public;
type Siblings = Roots["root599"];
type Leaves = Siblings["branch299"]["region"]["district"]["street"]["building"]["floor"];
type Find = Leaves["leaf99"]["find"];
export type Contracts = [
  Check<Equals<keyof Roots, ${nameUnion(rootNames)}>>,
  Check<Equals<keyof Siblings, "find" | ${nameUnion(siblingNames)}>>,
  Check<Equals<keyof Leaves, ${nameUnion(leafNames)}>>,
  Check<Equals<keyof typeof refs.internal, never>>,
  Check<Equals<Ref.Returns<Roots["root0"]["find"]>, "root0">>,
  Check<Equals<Ref.Returns<Siblings["find"]>, "root599">>,
  Check<Equals<Ref.Returns<Siblings["branch299"]["find"]>, "root599/branch299">>,
  Check<Equals<Ref.Returns<Find>, "${leafDirectory}/leaf99">>,
  Check<Equals<Ref.Args<Find>, { readonly key: string; readonly archived?: boolean }>>,
  Check<Equals<Ref.Error<Find>, "Missing">>,
];
`;

const runNode = Effect.fn("runNode")(function* (
  packageRoot: string,
  commandArguments: ReadonlyArray<string>,
) {
  const spawner = yield* ChildProcessSpawner;
  const child = yield* spawner.spawn(
    ChildProcess.make(process.execPath, commandArguments, {
      cwd: packageRoot,
      extendEnv: false,
    }),
  );
  const diagnostics = yield* child.all.pipe(
    Stream.decodeText(),
    Stream.mkString,
  );
  const exitCode = yield* child.exitCode;
  assert.strictEqual(
    exitCode,
    0,
    `${Array.join(commandArguments, " ")}: ${diagnostics}`,
  );
});

const checkDeclarations = Effect.fn("checkDeclarations")(function* (
  packageRoot: string,
  exactOptionalPropertyTypes: boolean,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const compiler = yield* path.fromFileUrl(
    new URL(
      "dist/effect-tsgo.cjs",
      import.meta.resolve("@effect/tsgo/package.json"),
    ),
  );
  const compile = (configuration: string) =>
    runNode(packageRoot, [
      compiler,
      "tsrs",
      "--project",
      configuration,
      "--exactOptionalPropertyTypes",
      `${exactOptionalPropertyTypes}`,
    ]);

  yield* compile("tsconfig.json");
  for (const [declaration, byteBudget] of [
    ["spec.d.ts", 128 * 1024],
    ["refs.d.ts", 512],
  ] as const) {
    const contents = yield* fileSystem.readFile(
      path.join(packageRoot, "types/confect/_generated", declaration),
    );
    assert.isBelow(contents.byteLength, byteBudget, declaration);
  }
  yield* compile("consumer.json");
  yield* fileSystem.remove(path.join(packageRoot, "types"), {
    recursive: true,
  });
});

const scaleProject = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const packageRoot = yield* fileSystem.makeTempDirectoryScoped({
    directory: path.resolve(import.meta.dirname, "../.."),
    prefix: ".scale-",
  });
  const write = (fileName: string, contents: string) =>
    fileSystem.writeFileString(path.join(packageRoot, fileName), contents);
  yield* write("package.json", '{"type":"module"}');
  yield* write(
    "tsconfig.json",
    `{
  "compilerOptions": {
    "module": "ESNext", "target": "ESNext", "moduleResolution": "Bundler",
    "strict": true, "skipLibCheck": true, "rootDir": ".", "outDir": "types",
    "declaration": true, "emitDeclarationOnly": true
  },
  "files": ["confect/_generated/refs.ts"]
}`,
  );
  yield* write(
    "consumer.json",
    `{
  "extends": "./tsconfig.json",
  "compilerOptions": { "emitDeclarationOnly": false, "noEmit": true },
  "files": ["consumer.ts"]
}`,
  );
  yield* write("consumer.ts", declarationConsumer);
  yield* fileSystem.makeDirectory(path.join(packageRoot, "convex"));
  yield* writeGroups(packageRoot);
  return packageRoot;
});

layer(NodeServices.layer, { excludeTestServices: true })(
  "consumer declarations",
  (it) => {
    it.effect(
      "preserves precise refs for 600 roots, 300 siblings and 100 deep leaves with either optional-property mode",
      () =>
        Effect.gen(function* () {
          const packageRoot = yield* scaleProject;
          const path = yield* Path.Path;
          const executable = path.resolve(
            import.meta.dirname,
            "../../bin/confect.mjs",
          );
          yield* runNode(packageRoot, [
            executable,
            "build",
            "--target",
            "convex",
          ]);
          yield* checkDeclarations(packageRoot, true);
          yield* checkDeclarations(packageRoot, false);
        }).pipe(Effect.scoped),
      120_000,
    );
  },
);
