import * as NodeAssert from "node:assert/strict";
import * as Convex from "@distilled.cloud/convex";
import * as Push from "@distilled.cloud/convex/unstable/functions";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Array from "effect/Array";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import * as Match from "effect/Match";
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
import { Deployment } from "../../../packages/deploy/dist/index.js";
import manifest from "../package.json" with { type: "json" };
import * as DisposableBackend from "./DisposableBackend.ts";

const convexVersion = manifest.devDependencies.convex;
const sdkModuleSpecifier = "../../functions/_generated/api";
const SdkMode = Schema.Literals(["independent", "generated"]);

const Route = Schema.Literals(["official", "direct"]);

const fixtureFiles = (sdkMode: typeof SdkMode.Type) => ({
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
    ${Match.value(sdkMode).pipe(
      Match.when(
        "generated",
        () => `import { api } from "${sdkModuleSpecifier}";
           import { getFunctionName } from "convex/server";
           const functionName = getFunctionName(api.manual.double);`,
      ),
      Match.when("independent", () => `const functionName = "manual:double";`),
      Match.exhaustive,
    )}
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
  backendExecutablePath: string,
  sdkMode: typeof SdkMode.Type,
  route: typeof Route.Type,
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
  for (const [fileName, contents] of Record.toEntries(fixtureFiles(sdkMode))) {
    const filePath = path.join(packageRoot, fileName);
    yield* fileSystem.makeDirectory(path.dirname(filePath), {
      recursive: true,
    });
    yield* fileSystem.writeFileString(filePath, contents);
  }
  const adminKey = yield* DisposableBackend.start(backendExecutablePath);
  const runConvex = Effect.fn("ConvexCli.run")(function* (
    command: string,
    ...commandArguments: ReadonlyArray<string>
  ) {
    const convexProcess = yield* ChildProcess.make(
      process.execPath,
      [
        "node_modules/convex/bin/main.js",
        command,
        ...commandArguments,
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
    const standardOutput = yield* convexProcess.stdout.pipe(
      Stream.decodeText(),
      Stream.mkString,
    );
    const exitCode = yield* convexProcess.exitCode;
    NodeAssert.equal(
      exitCode,
      0,
      `convex ${command} failed (${sdkMode} SDK fixture)`,
    );
    return String.trim(standardOutput);
  });
  const deployOfficial = Effect.gen(function* () {
    const loadConfectApp = Project.discover(packageRoot).pipe(
      Effect.flatMap(ConfectApp.fromProject),
    );
    yield* Match.value(sdkMode).pipe(
      Match.when("independent", () => Effect.void),
      Match.when("generated", () =>
        Effect.gen(function* () {
          const missingSdkError = yield* Effect.flip(loadConfectApp).pipe(
            Effect.orDie,
          );
          NodeAssert.ok(ConfectApp.MissingSdkError.is(missingSdkError));
          NodeAssert.equal(missingSdkError.moduleSpecifier, sdkModuleSpecifier);
          NodeAssert.match(missingSdkError.message, /convex codegen/u);
          yield* runConvex("codegen", "--typecheck=disable");
        }),
      ),
      Match.exhaustive,
    );
    const confectApp = yield* loadConfectApp;
    const convexApp = yield* Effect.fromResult(
      ConvexApp.fromConfectApp(confectApp),
    );
    const renderedConvexModules = ConvexModules.fromConvexApp(convexApp);
    const successfulWrite = yield* ConvexModules.write(renderedConvexModules);
    NodeAssert.deepEqual(
      Array.map(
        successfulWrite.unmanagedModules,
        (file) => file.logicalModulePath,
      ),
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
  });
  yield* Match.value(route).pipe(
    Match.when("official", () => deployOfficial),
    Match.when("direct", () =>
      Deployment.buildAndPush(packageRoot).pipe(
        Effect.provideService(Deployment.Target, {
          url: DisposableBackend.url,
          adminKey,
        }),
      ),
    ),
    Match.exhaustive,
  );
  const functionSpecJson = yield* runConvex("function-spec");
  const { functions } = yield* Schema.decodeEffect(
    Schema.fromJsonString(
      Schema.Struct({ functions: Schema.Array(Schema.Unknown) }),
    ),
  )(functionSpecJson);
  NodeAssert.equal(functions.length, expectedFunctions.length);
  for (const expectedFunction of expectedFunctions) {
    const matchingFunctions = Array.filter(
      functions,
      Schema.is(
        Schema.Struct({
          identifier: Schema.Literal(expectedFunction.identifier),
        }),
      ),
    );
    NodeAssert.deepEqual(matchingFunctions, [expectedFunction]);
  }
  const deploymentConfigHashes = yield* Push.getConfigHashes({
    adminKey,
  });
  NodeAssert.equal(deploymentConfigHashes.udfServerVersion, convexVersion);
  const moduleHashesByPath = Record.fromIterableBy(
    deploymentConfigHashes.moduleHashes,
    (module) => module.path,
  );
  NodeAssert.equal(
    moduleHashesByPath["groups/messages.js"]?.environment,
    "isolate",
  );
  NodeAssert.equal(moduleHashesByPath["groups/files.js"]?.environment, "node");
  NodeAssert.equal(moduleHashesByPath["manual.js"]?.environment, "isolate");
  for (const [functionName, functionArgumentsJson, expectedReturnValue] of [
    [
      "groups/messages:describe",
      '{"name":"operation"}',
      "operation: manual:double",
    ],
    ["groups/files:fileName", '{"path":"folder/note.txt"}', "note.txt"],
    ["manual:double", '{"value":21}', 42],
  ] as const) {
    const returnValueJson = yield* runConvex(
      "run",
      functionName,
      functionArgumentsJson,
    );
    const returnValue = yield* Schema.decodeEffect(
      Schema.fromJsonString(Schema.Unknown),
    )(returnValueJson);
    NodeAssert.equal(returnValue, expectedReturnValue, functionName);
  }
  yield* Console.log(
    `Convex ${convexVersion} ${route} passed with ${sdkMode} SDK fixture`,
  );
});

Effect.gen(function* () {
  const backendExecutablePath = process.argv[2];
  NodeAssert.ok(backendExecutablePath, "Pass the path to convex-local-backend");
  for (const sdkMode of SdkMode.literals) {
    for (const route of Route.literals) {
      yield* Effect.scoped(exercise(backendExecutablePath, sdkMode, route));
    }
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
