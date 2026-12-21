import * as NodeAssert from "node:assert/strict";
import * as Convex from "@distilled.cloud/convex";
import * as Deployment from "@distilled.cloud/convex/unstable/functions";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Array from "effect/Array";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import { Path } from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import {
  ConfectApp,
  ConvexApp,
  ConvexModules,
  Project,
} from "../../../packages/compiler/dist/index.js";
import manifest from "../package.json" with { type: "json" };
import * as DisposableBackend from "./DisposableBackend.ts";

const convexVersion = manifest.devDependencies.convex;
const sdkModuleSpecifier = "../../functions/_generated/api";
const SdkMode = Schema.Literals(["independent", "generated"]);

const fixture = (sdkMode: typeof SdkMode.Type) => ({
  "package.json": `{"type":"module","dependencies":{"convex":"${convexVersion}"}}`,
  "tsconfig.json": "{}",
  "convex.json": `{"functions":"backend/functions"}`,
  "backend/functions/manual.ts": `
    import { mutationGeneric } from "convex/server";
    import { v } from "convex/values";
    export const double = mutationGeneric({
      args: { value: v.number() },
      returns: v.number(),
      handler: (_context, { value }) => value * 2,
    });`,
  "backend/confect/groups/messages.spec.ts": `
    import { FunctionSpec, GroupSpec } from "@confect/core";
    import * as Schema from "effect/Schema";
    export default GroupSpec.make().addFunction(FunctionSpec.publicQuery({
      name: "describe",
      args: () => ({ name: Schema.String }),
      returns: () => Schema.String,
    }));`,
  "backend/confect/groups/messages.impl.ts": `
    import * as Effect from "effect/Effect";
    import * as Layer from "effect/Layer";
    import { FunctionImpl, GroupImpl } from "../_generated/server";
    import messagesSpec from "./messages.spec";
    ${
      sdkMode === "generated"
        ? `import { api } from "${sdkModuleSpecifier}";
           import { getFunctionName } from "convex/server";
           const functionName = getFunctionName(api.manual.double);`
        : `const functionName = "manual:double";`
    }
    export default GroupImpl.make(messagesSpec).pipe(
      Layer.provide(FunctionImpl.make(messagesSpec, "describe", ({ name }) =>
        Effect.succeed(name + ": " + functionName))),
      GroupImpl.finalize,
    );`,
  "backend/confect/groups/files.spec.ts": `
    import { FunctionSpec, GroupSpec } from "@confect/core";
    import * as Schema from "effect/Schema";
    export default GroupSpec.makeNode().addFunction(FunctionSpec.internalNodeAction({
      name: "fileName",
      args: () => ({ path: Schema.String }),
      returns: () => Schema.String,
    }));`,
  "backend/confect/groups/files.impl.ts": `
    import * as NodePath from "node:path";
    import * as Effect from "effect/Effect";
    import * as Layer from "effect/Layer";
    import { FunctionImpl, GroupImpl } from "../_generated/server";
    import filesSpec from "./files.spec";
    export default GroupImpl.make(filesSpec).pipe(
      Layer.provide(FunctionImpl.make(filesSpec, "fileName", ({ path }) =>
        Effect.succeed(NodePath.posix.basename(path)))),
      GroupImpl.finalize,
    );`,
});

const requiredArgument = (name: string, type: "number" | "string") => ({
  type: "object",
  value: { [name]: { fieldType: { type }, optional: false } },
});

const expectedFunctions = [
  {
    identifier: "groups/messages.js:describe",
    functionType: "Query",
    visibility: { kind: "public" },
    args: requiredArgument("name", "string"),
    returns: { type: "string" },
  },
  {
    identifier: "groups/files.js:fileName",
    functionType: "Action",
    visibility: { kind: "internal" },
    args: requiredArgument("path", "string"),
    returns: { type: "string" },
  },
  {
    identifier: "manual.js:double",
    functionType: "Mutation",
    visibility: { kind: "public" },
    args: requiredArgument("value", "number"),
    returns: { type: "number" },
  },
] as const;

const exercise = Effect.fn("ConvexCli.exercise")(function* (
  executablePath: string,
  sdkMode: typeof SdkMode.Type,
) {
  const fileSystem = yield* FileSystem;
  const path = yield* Path;
  const packageRoot = yield* fileSystem.makeTempDirectoryScoped({
    prefix: "confect-convex-cli-",
  });
  yield* fileSystem.symlink(
    path.resolve(import.meta.dirname, "../fixtures/node_modules"),
    path.join(packageRoot, "node_modules"),
  );
  for (const [fileName, contents] of Record.toEntries(fixture(sdkMode))) {
    const filePath = path.join(packageRoot, fileName);
    yield* fileSystem.makeDirectory(path.dirname(filePath), {
      recursive: true,
    });
    yield* fileSystem.writeFileString(filePath, contents);
  }
  const adminKey = yield* DisposableBackend.start(executablePath);
  const runConvex = Effect.fn("ConvexCli.run")(function* (
    command: string,
    ...arguments_: ReadonlyArray<string>
  ) {
    const child = yield* ChildProcess.make(
      process.execPath,
      [
        "node_modules/convex/bin/main.js",
        command,
        ...arguments_,
        "--url",
        DisposableBackend.url,
        "--admin-key",
        adminKey,
      ],
      {
        ...DisposableBackend.isolatedProcessOptions(packageRoot, path),
        stderr: "ignore",
      },
    );
    const output = yield* child.stdout.pipe(
      Stream.decodeText(),
      Stream.mkString,
    );
    const status = yield* child.exitCode;
    NodeAssert.equal(
      status,
      0,
      `convex ${command} failed (${sdkMode} SDK fixture)`,
    );
    return String.trim(output);
  });
  const loadConfectApp = Project.discover(packageRoot).pipe(
    Effect.flatMap(ConfectApp.fromProject),
  );
  if (sdkMode === "generated") {
    const missingSdkError = yield* Effect.flip(loadConfectApp).pipe(
      Effect.orDie,
    );
    NodeAssert.ok(ConfectApp.MissingSdkError.is(missingSdkError));
    NodeAssert.equal(missingSdkError.moduleSpecifier, sdkModuleSpecifier);
    NodeAssert.match(missingSdkError.message, /convex codegen/u);
    yield* runConvex("codegen", "--typecheck=disable");
  }
  const confectApp = yield* loadConfectApp;
  const convexApp = yield* Effect.fromResult(
    ConvexApp.fromConfectApp(confectApp),
  );
  const rendered = ConvexModules.fromConvexApp(convexApp);
  const written = yield* ConvexModules.write(rendered);
  NodeAssert.deepEqual(
    Array.map(written.unmanagedModules, (file) => file.logicalModulePath),
    ["backend/functions/manual.ts"],
  );
  const sdkExists = yield* fileSystem.exists(
    path.join(confectApp.functionsDirectory, "_generated"),
  );
  NodeAssert.equal(sdkExists, sdkMode === "generated");
  yield* runConvex(
    "deploy",
    "--yes",
    "--typecheck=disable",
    "--codegen=disable",
  );
  const specification = yield* runConvex("function-spec");
  const { functions } = yield* Schema.decodeEffect(
    Schema.fromJsonString(
      Schema.Struct({ functions: Schema.Array(Schema.Unknown) }),
    ),
  )(specification);
  NodeAssert.equal(functions.length, expectedFunctions.length);
  for (const expected of expectedFunctions) {
    const matches = Array.filter(
      functions,
      Schema.is(
        Schema.Struct({ identifier: Schema.Literal(expected.identifier) }),
      ),
    );
    NodeAssert.deepEqual(matches, [expected]);
  }
  const deployment = yield* Deployment.getConfigHashes({ adminKey });
  NodeAssert.equal(deployment.udfServerVersion, convexVersion);
  const modulesByPath = Record.fromIterableBy(
    deployment.moduleHashes,
    (module) => module.path,
  );
  NodeAssert.equal(modulesByPath["groups/messages.js"]?.environment, "isolate");
  NodeAssert.equal(modulesByPath["groups/files.js"]?.environment, "node");
  NodeAssert.equal(modulesByPath["manual.js"]?.environment, "isolate");
  for (const [functionName, args, expected] of [
    [
      "groups/messages:describe",
      '{"name":"operation"}',
      "operation: manual:double",
    ],
    ["groups/files:fileName", '{"path":"folder/note.txt"}', "note.txt"],
    ["manual:double", '{"value":21}', 42],
  ] as const) {
    const output = yield* runConvex("run", functionName, args);
    const result = yield* Schema.decodeEffect(
      Schema.fromJsonString(Schema.Unknown),
    )(output);
    NodeAssert.equal(result, expected, functionName);
  }
  yield* Console.log(
    `Convex CLI ${convexVersion} passed with ${sdkMode} SDK fixture`,
  );
});

Effect.gen(function* () {
  const executablePath = process.argv[2];
  NodeAssert.ok(executablePath, "Pass the path to convex-local-backend");
  for (const sdkMode of SdkMode.literals) {
    yield* Effect.scoped(exercise(executablePath, sdkMode));
  }
}).pipe(
  Effect.timeout("3 minutes"),
  Effect.mapError((error) => error._tag),
  Effect.provide([
    DisposableBackend.layer,
    Convex.fromDeployment({ url: DisposableBackend.url }),
  ]),
  NodeRuntime.runMain,
);
