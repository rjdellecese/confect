import assert from "node:assert/strict";
import * as Convex from "@distilled.cloud/convex";
import * as Functions from "@distilled.cloud/convex/functions";
import * as Push from "@distilled.cloud/convex/unstable/functions";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Console from "effect/Console";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import { FileSystem } from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Path } from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import { build } from "esbuild";

const version = "1.51.2";
const fixture = {
  "package.json": `{"dependencies":{"convex":"${version}"}}`,
  "convex/convex.config.ts": `
    import { defineApp } from "convex/server";
    import child from "../child/convex.config";
    import workpool from "@convex-dev/workpool/convex.config";
    const app = defineApp();
    app.use(child);
    app.use(workpool, { name: "workpool" });
    export default app;`,
  "convex/schema.ts": `
    import { defineSchema, defineTable } from "convex/server";
    import { v } from "convex/values";
    export default defineSchema({
      notes: defineTable({ text: v.string() }).index("by_text", ["text"]),
    });`,
  "convex/probe.ts": `
    import { queryGeneric, componentsGeneric } from "convex/server";
    export const read = queryGeneric({
      handler: async ctx => ["isolate", await ctx.runQuery(componentsGeneric().child.probe.read, {})],
    });`,
  "convex/runtime.ts": `
    "use node";
    import { basename } from "node:path";
    import { actionGeneric } from "convex/server";
    export const run = actionGeneric({ handler: () => basename("/root/node") });`,
  "child/convex.config.ts": `
    import { defineComponent } from "convex/server";
    export default defineComponent("child");`,
  "child/probe.ts": `
    import { queryGeneric } from "convex/server";
    export const read = queryGeneric({ handler: () => "child" });`,
};

const bindings = new Map([
  [
    "../convex/_generated/api",
    `export { anyApi as internal } from "convex/server";`,
  ],
  [
    "../convex/_generated/server",
    `
    export {
      internalActionGeneric as internalAction,
      internalMutationGeneric as internalMutation,
      mutationGeneric as mutation,
      queryGeneric as query,
    } from "convex/server";`,
  ],
  [
    "./_generated/components",
    `
    import { componentsGeneric } from "convex/server";
    export const components = componentsGeneric();`,
  ],
]);

const bundleWorkpool = Effect.fn("bundleWorkpool")(function* (cwd: string) {
  const fs = yield* FileSystem;
  const path = yield* Path;
  const source = yield* fs.readFileString(
    path.resolve(
      import.meta.dirname,
      "../../../apps/example/confect/workpool.ts",
    ),
  );
  const { outputFiles } = yield* Effect.promise(() =>
    build({
      stdin: {
        contents: source,
        resolveDir: path.join(cwd, "confect"),
        loader: "ts",
      },
      bundle: true,
      format: "esm",
      conditions: ["convex", "module"],
      write: false,
      plugins: [
        {
          name: "workpool-bindings",
          setup(builder) {
            builder.onResolve({ filter: /_generated\// }, (args) =>
              args.importer === "<stdin>" && bindings.has(args.path)
                ? { path: args.path, namespace: "bindings" }
                : undefined,
            );
            builder.onLoad({ filter: /.*/, namespace: "bindings" }, (args) => {
              const contents = bindings.get(args.path);
              assert(contents);
              return { contents, resolveDir: cwd };
            });
          },
        },
      ],
    }),
  );
  return {
    path: "workpool.js",
    environment: "isolate",
    source: outputFiles[0].text,
  };
});

const fakeKey = "offline-only";
const Module = Schema.Struct({
  path: Schema.String,
  environment: Schema.Literals(["isolate", "node"]),
  source: Schema.String,
  sourceMap: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
});
const definition = {
  definition: Module,
  dependencies: Schema.String.pipe(Schema.Array, Schema.mutable),
  udfServerVersion: Schema.Literal(version),
};
const Capture = Schema.fromJsonString(
  Schema.Struct({
    adminKey: Schema.Literal(fakeKey),
    functions: Schema.Literal("convex/"),
    appDefinition: Schema.Struct({
      ...definition,
      schema: Module,
      changedModules: Module.pipe(Schema.Array, Schema.mutable),
    }),
    componentDefinitions: Schema.Struct({
      ...definition,
      definitionPath: Schema.String,
      schema: Module.pipe(Schema.NullOr, Schema.optionalKey),
      functions: Module.pipe(Schema.Array, Schema.mutable),
    }).pipe(Schema.Array, Schema.mutable),
    nodeDependencies: Schema.Tuple([]),
  }),
);

const isolated = (cwd: string, path: Path) =>
  ({
    cwd,
    env: { HOME: cwd, PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin` },
    stdin: "ignore",
    forceKillAfter: "2 seconds",
  }) as const;

const capture = Effect.gen(function* () {
  const fs = yield* FileSystem;
  const path = yield* Path;
  const spawner = yield* ChildProcessSpawner;
  const cwd = yield* fs.makeTempDirectoryScoped({
    directory: "/dev/shm",
    prefix: "confect-capture-",
  });
  yield* fs.symlink(
    path.resolve(import.meta.dirname, "../node_modules"),
    path.join(cwd, "node_modules"),
  );
  for (const dir of ["confect", "convex", "child"]) {
    yield* fs.makeDirectory(path.join(cwd, dir));
  }
  for (const [file, contents] of Record.toEntries(fixture)) {
    yield* fs.writeFileString(path.join(cwd, file), contents);
  }
  const command = ChildProcess.make(
    "unshare",
    [
      "-rn",
      process.execPath,
      "node_modules/convex/bin/main.js",
      "deploy",
      "--url",
      "http://127.0.0.1:1",
      "--admin-key",
      fakeKey,
      "--yes",
      "--typecheck=disable",
      "--codegen=disable",
      "--push-all-modules",
      "--write-push-request",
      "request",
    ],
    { ...isolated(cwd, path), stdout: "ignore" },
  );
  const run = Effect.gen(function* () {
    const handle = yield* spawner.spawn(command);
    const stderr = yield* handle.stderr.pipe(
      Stream.decodeText(),
      Stream.mkString,
    );
    const status = yield* handle.exitCode;
    return { status, stderr };
  }).pipe(Effect.scoped, Effect.timeout("30 seconds"));
  const requestPath = path.join(cwd, "request.json");
  const result = yield* run;
  assert.equal(
    result.status,
    0,
    "Offline capture failed; check unshare -rn support",
  );
  const raw = yield* fs.readFileString(requestPath);
  yield* fs.remove(requestPath);
  const decoded = Schema.decodeOption(Capture)(raw);
  assert.equal(decoded._tag, "Some", "Unexpected CLI request");
  const { appDefinition, componentDefinitions, functions } = decoded.value;
  const entries = Array.filter(
    appDefinition.changedModules,
    (m) => !String.startsWith(m.path, "_deps/"),
  );
  assert.deepEqual(
    Array.map(entries, (m) => `${m.path}:${m.environment}`).sort(),
    ["probe.js:isolate", "runtime.js:node"],
  );
  const find = (name: string) =>
    Option.getOrThrow(
      Array.findFirst(componentDefinitions, (c) =>
        String.endsWith(
          c.definitionPath,
          `/@convex-dev/${name}/dist/component`,
        ),
      ),
    );
  const pool = find("workpool");
  const worker = find("batch-worker");
  assert.equal(componentDefinitions.length, 3);
  assert.deepEqual(
    new Set(appDefinition.dependencies),
    new Set(["../child", pool.definitionPath]),
  );
  assert.deepEqual(pool.dependencies, [worker.definitionPath]);
  assert(
    Array.every(componentDefinitions, (c) =>
      Array.every(c.functions, (m) => m.environment === "isolate"),
    ),
  );
  yield* fs.writeFileString(
    path.join(cwd, "child/runtime.ts"),
    fixture["convex/runtime.ts"],
  );
  const invalid = yield* run;
  assert.equal(invalid.status, 1);
  assert(
    String.includes(
      invalid.stderr,
      `"use node" directive is not supported in components`,
    ),
    "Expected the reference CLI to reject a Node action in the child",
  );
  const written = yield* fs.exists(requestPath);
  assert(!written);
  const workpool = yield* bundleWorkpool(cwd);
  for (const dir of ["confect", "convex"]) {
    const generated = yield* fs.exists(path.join(cwd, dir, "_generated"));
    assert(!generated);
  }
  return {
    functions,
    componentDefinitions,
    nodeDependencies: [],
    appDefinition: {
      ...appDefinition,
      changedModules: [...appDefinition.changedModules, workpool],
    },
  };
}).pipe(Effect.scoped);

const url = "http://127.0.0.1:3210";

function success(response: Functions.UdfResponse) {
  assert.equal(response.status, "success");
  return response.value;
}

const exercise = Effect.fn("exercise")(function* (
  request: Push.StartPushRequest,
) {
  const { adminKey } = request;
  const hashes = Push.getConfigHashes({ adminKey });
  const initial = yield* hashes;
  assert.equal(initial.moduleHashes.length, 0);
  yield* Console.log("Evaluating schemas and uploading for analysis");
  const prediction = yield* Push.evaluateSchema(request);
  assert(
    Array.some(
      prediction.componentSchemaEvaluations[""]?.indexes ?? [],
      (index) => index.name === "notes.by_text" && index.change === "added",
    ),
  );
  const evaluated = yield* Push.evaluatePush(request);
  assert(
    Array.some(
      evaluated.schemaChange.indexDiffs?.[""]?.addedIndexes ?? [],
      (index) => index.name === "notes.by_text",
    ),
  );
  const afterEvaluation = yield* hashes;
  assert.equal(afterEvaluation.moduleHashes.length, 0);
  yield* Console.log("Staging and waiting for schemas");
  const started = yield* Push.startPush(request);
  const analysis = yield* Schema.decodeUnknownEffect(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        functions: Schema.Record(Schema.String, Schema.Unknown),
      }),
    ),
  )(started.analysis);
  for (const file of ["probe.js", "runtime.js", "workpool.js"]) {
    assert(analysis[""]?.functions[file], `Missing root analysis for ${file}`);
  }
  assert(analysis["../child"]?.functions["probe.js"], "Missing child analysis");
  const status = yield* Push.waitForSchema({
    adminKey,
    schemaChange: started.schemaChange,
  }).pipe(Effect.repeat({ while: (state) => state.type === "inProgress" }));
  assert.equal(status.type, "complete");
  const beforeFinish = yield* hashes;
  assert.equal(beforeFinish.moduleHashes.length, 0);
  yield* Console.log("Finishing the push");
  const finished = yield* Push.finishPush({
    adminKey,
    startPush: started,
    dryRun: false,
  });
  assert.equal(finished.componentDiffs.child?.diffType.type, "create");
  assert.equal(finished.componentDiffs.workpool?.diffType.type, "create");
  const committed = yield* hashes;
  assert.equal(committed.udfServerVersion, version);
  yield* Console.log("Invoking isolate, child and Node functions");
  const read = yield* Functions.query({ path: "probe:read", args: {} });
  assert.deepEqual(success(read), ["isolate", "child"]);
  const action = yield* Functions.action({ path: "runtime:run", args: {} });
  assert.equal(success(action), "node");
  yield* Console.log("Invoking Workpool");
  const queued = yield* Functions.mutation({
    path: "workpool:enqueue",
    args: {},
  });
  const workId = success(queued);
  assert(typeof workId === "string");
  yield* Functions.query({ path: "workpool:status", args: { workId } }).pipe(
    Effect.map(success),
    Effect.flatMap(
      Schema.decodeUnknownEffect(
        Schema.Struct({
          state: Schema.Literals(["pending", "running", "finished"]),
        }),
      ),
    ),
    Effect.repeat({
      until: ({ state }) => state === "finished",
      schedule: Schedule.spaced("250 millis"),
    }),
  );
  yield* HttpClient.get(`${url}/api/stream_function_logs?cursor=0`, {
    headers: { Authorization: `Convex ${Redacted.value(adminKey)}` },
  }).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(
      HttpClientResponse.schemaBodyJson(
        Schema.Struct({
          entries: Schema.Array(
            Schema.Struct({ logLines: Schema.Array(Schema.String) }),
          ),
        }),
      ),
    ),
    Effect.repeat({
      until: (logs) =>
        Array.some(logs.entries, (entry) =>
          Array.some(entry.logLines, (line) =>
            String.includes(line, "Background work completed successfully"),
          ),
        ),
      schedule: Schedule.spaced("250 millis"),
    }),
    Effect.timeout("10 seconds"),
  );
});

const proof = Effect.gen(function* () {
  const fs = yield* FileSystem;
  const path = yield* Path;
  const spawner = yield* ChildProcessSpawner;
  const random = yield* SecureRandom.SecureRandom;
  const target = process.argv[2];
  assert(target, "Pass --offline or the path to convex-local-backend");
  const modules = yield* capture;
  yield* Console.log(
    "Offline capture, invalid child and virtual bindings passed",
  );
  if (target === "--offline") {
    return;
  }
  const binary = path.resolve(target);
  const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "confect-backend-" });
  const suffix = yield* random.randomBytes(8);
  const instance = `proof-${Hex.encode(suffix)}`;
  const secret = yield* random.randomBytes(32);
  const credentials = [
    "--instance-name",
    instance,
    "--instance-secret",
    Redacted.make(Hex.encode(secret)),
  ];
  const options = { ...isolated(cwd, path), stderr: "ignore" } as const;
  const keygen = yield* spawner.spawn(
    ChildProcess.make(binary, ["keygen", "admin-key", ...credentials], options),
  );
  const adminKey = yield* keygen.stdout.pipe(
    Stream.decodeText(),
    Stream.mkString,
    Effect.map(String.trim),
    Effect.map(Redacted.make),
  );
  const code = yield* keygen.exitCode;
  assert.equal(code, 0, "Local key generation failed");
  yield* spawner.spawn(
    ChildProcess.make(
      binary,
      ["--interface", "127.0.0.1", "--disable-beacon", ...credentials],
      { ...options, stdout: "ignore" },
    ),
  );
  const name = yield* HttpClient.get(`${url}/instance_name`).pipe(
    Effect.flatMap((response) => response.text),
    Effect.retry(Schedule.spaced("100 millis")),
    Effect.timeout("20 seconds"),
  );
  assert(name === instance, "Port 3210 is not our backend");
  yield* exercise({ ...modules, adminKey, dryRun: false }).pipe(
    Effect.timeout("90 seconds"),
  );
  yield* Console.log("Direct push proof passed");
});

proof.pipe(
  Effect.scoped,
  Effect.timeout("3 minutes"),
  Effect.mapError((error) => error._tag),
  Effect.provide([
    NodeServices.layer,
    SecureRandom.layerWebCrypto,
    Convex.fromDeployment({ url }),
    FetchHttpClient.layer.pipe(
      Layer.provide(
        Layer.succeed(FetchHttpClient.RequestInit, { redirect: "error" }),
      ),
    ),
  ]),
  NodeRuntime.runMain,
);
