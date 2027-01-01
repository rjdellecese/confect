import * as NodeAssert from "node:assert/strict";
import * as Convex from "@distilled.cloud/convex";
import * as Functions from "@distilled.cloud/convex/functions";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Console from "effect/Console";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as ChildProcess from "effect/process/ChildProcess";
import { standaloneSources } from "../../../packages/bundle/test/integration/example.ts";
import * as DeploymentChecks from "./DeploymentChecks.ts";
import * as DisposableBackend from "./DisposableBackend.ts";

const commitProxy = Effect.gen(function* () {
  const server = yield* Layer.build(NodeHttpServer.layerTest).pipe(
    Effect.map(Context.get(HttpServer.HttpServer)),
  );
  const confirmations =
    yield* Queue.unbounded<Deferred.Deferred<"deliver" | "lose">>();
  const stages = yield* Ref.make<ReadonlyArray<string>>([]);
  yield* server.serve(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const stage = request.url;
      if (stage !== "/api/deploy2/wait_for_schema") {
        yield* Ref.update(stages, (previous) => [...previous, stage]);
      }
      const requestBody = yield* request.arrayBuffer;
      const response = yield* HttpClient.post(
        `${DisposableBackend.url}${stage}`,
        {
          body: HttpBody.uint8Array(
            new Uint8Array(requestBody),
            "application/json",
          ),
        },
      );
      const reply = yield* response.arrayBuffer;
      if (stage === "/api/deploy2/finish_push" && response.status === 200) {
        const confirmation = yield* Deferred.make<"deliver" | "lose">();
        yield* Queue.offer(confirmations, confirmation);
        const disposition = yield* Deferred.await(confirmation);
        yield* Ref.update(stages, (previous) => [...previous, disposition]);
        if (disposition === "lose") {
          return HttpServerResponse.empty({ status: 502 });
        }
      }
      return HttpServerResponse.uint8Array(new Uint8Array(reply), {
        status: response.status,
        contentType: "application/json",
      });
    }),
  );
  return {
    url: HttpServer.formatAddress(server.address),
    nextConfirmation: Queue.take(confirmations),
    stages: Ref.get(stages),
  };
});

const expectRevision = Effect.fn("CliWatch.expectRevision")(function* (
  expected: number,
) {
  const response = yield* Functions.query({ path: "revision:read", args: {} });
  NodeAssert.equal(DeploymentChecks.success(response), expected);
});

const exercise = Effect.gen(function* () {
  const executable = process.argv[2];
  NodeAssert.ok(executable, "Pass the path to convex-local-backend");
  const { packageRoot, destination, fileSystem } = yield* standaloneSources;
  const path = yield* Path.Path;
  const home = yield* fileSystem.makeTempDirectoryScoped();
  const cli = path.resolve(
    import.meta.dirname,
    "../../../packages/cli/bin/confect.mjs",
  );
  const adminKey = yield* DisposableBackend.start(executable);
  const proxy = yield* commitProxy;
  const writeRevision = (revision: number) =>
    fileSystem.writeFileString(
      destination("revision.ts"),
      `export const revision = ${revision};`,
    );
  yield* writeRevision(1);
  yield* fileSystem.writeFileString(
    destination("confect/revision.spec.ts"),
    `
    import { FunctionSpec, GroupSpec } from "@confect/core";
    import * as Schema from "effect/Schema";
    export default GroupSpec.make().addFunction(FunctionSpec.publicQuery({
      name: "read", returns: () => Schema.Finite,
    }));`,
  );
  yield* fileSystem.writeFileString(
    destination("confect/revision.impl.ts"),
    `
    import * as Effect from "effect/Effect";
    import * as Layer from "effect/Layer";
    import { FunctionImpl, GroupImpl } from "./_generated/server";
    import revisionSpec from "./revision.spec";
    import { revision } from "../revision";
    export default GroupImpl.make(revisionSpec).pipe(
      Layer.provide(FunctionImpl.make(revisionSpec, "read", () => Effect.succeed(revision))),
      GroupImpl.finalize,
    );`,
  );
  const startWatcher = Effect.fn("CliWatch.startWatcher")(function* () {
    const options = DisposableBackend.isolatedProcessOptions(home, path);
    const child = yield* ChildProcess.make(
      process.execPath,
      [
        ...(process.versions.bun === undefined
          ? []
          : ["--no-env-file", "--no-install"]),
        cli,
        "dev",
        "--url",
        proxy.url,
      ],
      {
        ...options,
        cwd: packageRoot,
        extendEnv: false,
        env: {
          ...options.env,
          CONFECT_DEV_URL: proxy.url,
          CONFECT_DEV_KEY: adminKey,
          CONFECT_DEPLOY_URL: "http://127.0.0.1:1",
          CONFECT_DEPLOY_KEY: "unused-deployment-key",
        },
      },
    );
    const reports = yield* child.all.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.tap((line) =>
        Effect.sync(() => {
          NodeAssert.ok(!String.includes(line, Redacted.value(adminKey)));
          NodeAssert.ok(!String.includes(line, "sourceMap"));
        }),
      ),
      Stream.filter(
        (line) => String.trim(line) !== "" && String.trim(line) !== "ERROR",
      ),
      Stream.toQueue({ capacity: 32 }),
    );
    const expectReport = (expected: string) =>
      Queue.take(reports).pipe(
        Effect.map((line) =>
          NodeAssert.ok(
            String.includes(line, expected),
            `Expected ${expected}`,
          ),
        ),
      );
    yield* expectReport(
      `Confect build runtime: ${process.versions.bun === undefined ? "Node.js" : "Bun"}`,
    );
    yield* expectReport(`Development deployment: ${proxy.url}`);
    return { child, expectReport };
  });
  const { child, expectReport } = yield* startWatcher();
  const first = yield* proxy.nextConfirmation;
  for (const helper of ["refs.ts", "components.ts", "server.ts"]) {
    const exists = yield* fileSystem.exists(
      destination(`confect/_generated/${helper}`),
    );
    NodeAssert.ok(exists);
  }
  yield* expectRevision(1);
  for (const revision of [2, 3, 4]) {
    yield* writeRevision(revision);
  }
  yield* DeploymentChecks.exerciseWorkpool(adminKey);
  yield* Deferred.succeed(first, "deliver");
  yield* expectReport("Committed artifact");
  const latest = yield* proxy.nextConfirmation;
  yield* expectRevision(4);
  yield* Deferred.succeed(latest, "deliver");
  yield* expectReport("Committed artifact");
  yield* fileSystem.writeFileString(
    destination("revision.ts"),
    "export const revision = ;",
  );
  yield* expectReport("ModuleReadError");
  yield* expectRevision(4);
  yield* writeRevision(5);
  const ambiguous = yield* proxy.nextConfirmation;
  yield* writeRevision(6);
  yield* Deferred.succeed(ambiguous, "lose");
  yield* expectReport("UnknownCommitOutcomeError");
  const status = yield* child.exitCode;
  NodeAssert.equal(status, 1);
  yield* expectRevision(5);
  const restarted = yield* startWatcher();
  const last = yield* proxy.nextConfirmation;
  yield* writeRevision(7);
  yield* Effect.sync(() => process.kill(restarted.child.pid, "SIGTERM"));
  yield* expectRevision(6);
  const running = yield* restarted.child.isRunning;
  NodeAssert.ok(running);
  yield* Deferred.succeed(last, "deliver");
  const shutdown = yield* restarted.child.exitCode;
  NodeAssert.equal(shutdown, 130);
  const stages = yield* proxy.stages;
  const push = ["/api/deploy2/start_push", "/api/deploy2/finish_push"];
  NodeAssert.deepEqual(stages, [
    ...push,
    "deliver",
    ...push,
    "deliver",
    ...push,
    "lose",
    ...push,
    "deliver",
  ]);
  for (const name of [
    "convex",
    "confect/_generated/registeredFunctions",
    "confect/_generated/convexSchema.ts",
    "confect/child/_generated",
  ]) {
    const exists = yield* fileSystem.exists(destination(name));
    NodeAssert.equal(exists, false);
  }
  yield* Console.log(
    "Direct watch: four commits, recovery, lost reply and shutdown passed",
  );
});

exercise.pipe(
  Effect.scoped,
  Effect.timeout("3 minutes"),
  Effect.mapError((error) => error._tag),
  Effect.provide([
    DisposableBackend.layer,
    Convex.fromDeployment({ url: DisposableBackend.url }),
  ]),
  NodeRuntime.runMain,
);
