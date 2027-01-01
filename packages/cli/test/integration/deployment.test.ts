import * as NodeBuffer from "node:buffer";
import * as Artifact from "@confect/bundle/Artifact";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { vi } from "vitest";
import * as BinaryConsumer from "./BinaryConsumer";

const build = ["build"];
const deploy = ["deploy"];
const syntheticKey = "synthetic-private-key";
const privateMessage = "sensitive-response-text";
const developmentEnvironment = (url: string) => ({
  CONFECT_DEV_URL: url,
  CONFECT_DEV_KEY: syntheticKey,
});
const assertSanitized = (output: string) => {
  for (const sensitive of [
    syntheticKey,
    privateMessage,
    "sourceMap",
    "private-source-literal",
  ]) {
    assert.isFalse(String.includes(output, sensitive));
  }
};

const application = Effect.gen(function* () {
  const consumer = yield* BinaryConsumer.make;
  yield* consumer.fileSystem.remove(consumer.absolutePath("convex"));
  const requested = vi.fn<() => void>();
  const server = yield* Layer.build(NodeHttpServer.layerTest).pipe(
    Effect.map(Context.get(HttpServer.HttpServer)),
  );
  yield* server.serve(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      requested();
      yield* request.arrayBuffer;
      return HttpServerResponse.text(privateMessage, { status: 403 });
    }),
  );
  const url = HttpServer.formatAddress(server.address);
  const environment = {
    CONFECT_DEPLOY_URL: url,
    CONFECT_DEPLOY_KEY: syntheticKey,
  };
  const run = Effect.fn("DeploymentTest.run")(function* (
    args: ReadonlyArray<string>,
    env: Readonly<Record<string, string>> = environment,
    runtime?: typeof BinaryConsumer.Runtime.Type,
  ) {
    const { output, status } = yield* consumer.run(
      args,
      undefined,
      env,
      runtime,
    );
    assertSanitized(output);
    expect(output).not.toContain(BinaryConsumer.readiness);
    return { output, status };
  });
  const startDirect = Effect.fn("DeploymentTest.startDirect")(function* (
    runtime: typeof BinaryConsumer.Runtime.Type,
  ) {
    const watcher = yield* consumer.start(
      ["dev"],
      undefined,
      {
        ...developmentEnvironment(`${url}/`),
        CONFECT_DEPLOY_URL: "http://127.0.0.1:1",
        CONFECT_DEPLOY_KEY: "unused-deployment-key",
      },
      runtime,
    );
    const reports = yield* watcher.all.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.toQueue({ capacity: 32 }),
    );
    const expectReport = (expected: string) =>
      Queue.take(reports).pipe(
        Effect.map((line) => {
          assertSanitized(line);
          return expect(line).toContain(expected);
        }),
      );
    yield* expectReport(`Confect build runtime: ${runtime}`);
    yield* expectReport(`Development deployment: ${url}`);
    return expectReport;
  });
  return { ...consumer, run, startDirect, requested, url };
});

layer(NodeServices.layer, {
  excludeTestServices: true,
})("direct commands", (it) => {
  it.effect.each(BinaryConsumer.Runtime.literals)(
    "requires an independent development pair before watching or uploading on %s",
    (runtime) =>
      Effect.gen(function* () {
        const { run, requested, url } = yield* application;
        const direct = ["dev"];
        const help = yield* run(["dev", "--help"], {}, runtime);
        expect(help.status).toBe(0);
        expect(help.output).toContain("CONFECT_DEV_URL");
        expect(help.output).toContain("CONFECT_DEV_KEY");
        expect(help.output).not.toContain("Confect build runtime:");
        const otherCredentials = {
          CONFECT_DEPLOY_URL: url,
          CONFECT_DEPLOY_KEY: syntheticKey,
          CONVEX_SELF_HOSTED_URL: url,
          CONVEX_SELF_HOSTED_ADMIN_KEY: syntheticKey,
          CONVEX_DEPLOY_KEY: syntheticKey,
        };
        const rejected = Effect.fnUntraced(function* (
          args: ReadonlyArray<string>,
          environment: Readonly<Record<string, string>>,
          expected: string,
        ) {
          const { output, status } = yield* run(args, environment, runtime);
          expect(status).toBe(1);
          expect(output).toContain(expected);
          expect(output).not.toContain("Development deployment:");
          expect(output).not.toContain("Confect build runtime:");
        });
        yield* rejected(direct, {}, "CONFECT_DEV_URL");
        yield* rejected(direct, otherCredentials, "CONFECT_DEV_URL");
        yield* rejected(
          [...direct, "--url", url],
          {
            ...otherCredentials,
            CONFECT_DEV_KEY: syntheticKey,
          },
          "CONFECT_DEV_URL",
        );
        yield* rejected(
          direct,
          {
            ...otherCredentials,
            CONFECT_DEV_URL: url,
          },
          "CONFECT_DEV_KEY",
        );
        yield* rejected(
          [...direct, "--url", `${url}/`],
          developmentEnvironment(url),
          "Refusing deployment",
        );
        yield* rejected(
          ["dev", "--target", "convex", "--url", url],
          developmentEnvironment(url),
          "--url requires",
        );
        yield* rejected(
          direct,
          developmentEnvironment(`${url}/${syntheticKey}`),
          "InvalidTargetError",
        );
        yield* rejected(
          direct,
          {
            ...developmentEnvironment(url),
            CONFECT_DEV_KEY: `${syntheticKey} invalid`,
          },
          "CONFECT_DEV_KEY",
        );
        yield* rejected(
          deploy,
          developmentEnvironment(url),
          "CONFECT_DEPLOY_URL",
        );
        expect(requested).not.toHaveBeenCalled();
      }),
    60_000,
  );

  it.effect.each(BinaryConsumer.Runtime.literals)(
    "does not upload an incomplete app while a source directory is linked on %s",
    (runtime) =>
      Effect.gen(function* () {
        const { fileSystem, absolutePath, requested, startDirect, write } =
          yield* application;
        yield* write("shared/tasks.ts", `export const name = "task";`);
        const link = absolutePath("confect/tasks");
        yield* fileSystem.symlink(absolutePath("shared"), link);
        const expectReport = yield* startDirect(runtime);
        yield* expectReport("UnsupportedSourceEntryError");
        expect(requested).not.toHaveBeenCalled();
        yield* fileSystem.remove(link);
        yield* expectReport("RequestRejectedError");
        expect(requested).toHaveBeenCalledTimes(1);
      }),
    60_000,
  );

  it.effect.each(
    Array.flatMap(BinaryConsumer.Runtime.literals, (runtime) => [
      { runtime, linkedParent: false },
      { runtime, linkedParent: true },
    ]),
  )(
    "blocks pushes on unowned helpers and publishes each fixed revision once on $runtime (linked parent: $linkedParent)",
    ({ runtime, linkedParent }) =>
      Effect.gen(function* () {
        const {
          requested,
          startDirect,
          read,
          write,
          fileSystem,
          absolutePath,
          exists,
        } = yield* application;
        if (linkedParent) {
          yield* fileSystem.makeDirectory(absolutePath("src"));
          yield* fileSystem.symlink(
            absolutePath("src"),
            absolutePath("backend"),
          );
          yield* write("convex.json", `{"functions":"backend/functions"}`);
        }
        const parent = linkedParent ? "src/" : "";
        const refs = `${parent}confect/_generated/refs.ts`;
        const table = `${parent}confect/tables/tasks.ts`;
        const helper = `${parent}confect/_generated/tables/tasks.ts`;
        const tableSource = `import { Table } from "@confect/core"; export default Table.make(() => ({}));`;
        yield* write(
          `${parent}confect/jobs.spec.ts`,
          `
          import { FunctionSpec, GroupSpec } from "@confect/core";
          import * as Schema from "effect/Schema";
          export default GroupSpec.makeNode().addFunction(FunctionSpec.internalNodeAction({
            name: "run", returns: () => Schema.Null,
          }));`,
        );
        yield* write(
          `${parent}confect/jobs.impl.ts`,
          `
          import * as NodeFileSystem from "node:fs";
          import * as Effect from "effect/Effect";
          import * as Layer from "effect/Layer";
          import { FunctionImpl, GroupImpl } from "./_generated/server";
          import jobs from "./jobs.spec";
          NodeFileSystem.appendFileSync(new URL("../evaluations", import.meta.url), "run\\n");
          export default GroupImpl.make(jobs).pipe(
            Layer.provide(FunctionImpl.make(jobs, "run", () => Effect.succeed(null))),
            GroupImpl.finalize,
          );`,
        );
        yield* write(refs, "manual");
        const expectReport = yield* startDirect(runtime);
        yield* expectReport("ModuleConflictError");
        expect(requested).not.toHaveBeenCalled();
        const manualRefs = yield* read(refs);
        expect(manualRefs).toBe("manual");
        yield* fileSystem.remove(absolutePath(`${parent}confect/_generated`), {
          recursive: true,
        });
        yield* expectReport("RequestRejectedError");
        const generatedRefs = yield* exists(refs);
        expect(generatedRefs).toBe(true);
        yield* write(table, tableSource);
        yield* expectReport("RequestRejectedError");
        const addedTable = yield* exists(helper);
        expect(addedTable).toBe(true);
        yield* fileSystem.remove(absolutePath(table));
        yield* expectReport("RequestRejectedError");
        const removedTable = yield* exists(helper);
        expect(removedTable).toBe(false);
        const evaluations = yield* read(`${parent}evaluations`);
        expect(evaluations).toBe("run\nrun\nrun\nrun\n");
        const server = `${parent}confect/_generated/server.ts`;
        const generatedServer = yield* read(server);
        yield* write(server, "edited helper");
        yield* expectReport("ModifiedOutputError");
        expect(requested).toHaveBeenCalledTimes(3);
        const preserved = yield* read(server);
        expect(preserved).toBe("edited helper");
        yield* write(server, generatedServer);
        yield* expectReport("RequestRejectedError");
        yield* write(table, `throw new Error("private-source-literal");`);
        yield* expectReport("ImportError");
        expect(requested).toHaveBeenCalledTimes(4);
        const functionsDirectoryExists = yield* exists(
          linkedParent ? "src/functions" : "convex",
        );
        expect(functionsDirectoryExists).toBe(false);
      }),
    60_000,
  );

  it.effect.each(BinaryConsumer.Runtime.literals)(
    "notices type-only helper edits immediately after the first direct publish on %s",
    (runtime) =>
      Effect.gen(function* () {
        const {
          write,
          read,
          fileSystem,
          absolutePath,
          startDirect,
          requested,
        } = yield* application;
        yield* write(
          "confect/tables/tasks.ts",
          `import { Table } from "@confect/core"; export default Table.make(() => ({}));`,
        );
        const expectReport = yield* startDirect(runtime);
        yield* expectReport("RequestRejectedError");
        const docs = "confect/_generated/docs.ts";
        const generated = yield* read(docs);
        yield* write(docs, "edited");
        yield* expectReport("ModifiedOutputError").pipe(
          Effect.timeout("10 seconds"),
        );
        expect(requested).toHaveBeenCalledTimes(1);
        const preserved = yield* read(docs);
        expect(preserved).toBe("edited");
        yield* fileSystem.remove(absolutePath(docs));
        yield* expectReport("RequestRejectedError");
        const repaired = yield* read(docs);
        expect(repaired).toBe(generated);
        expect(requested).toHaveBeenCalledTimes(2);
      }),
    60_000,
  );

  it.effect.each(BinaryConsumer.Runtime.literals)(
    "recovers declaration and bundle-only inputs in direct dev on %s",
    (runtime) =>
      Effect.gen(function* () {
        const { write, startDirect, exists, requested } = yield* application;
        yield* write(
          "confect/tables/tasks.ts",
          `export { default } from "../../declaration";`,
        );
        yield* write(
          "declaration.ts",
          `throw new Error("private-source-literal");`,
        );
        const expectReport = yield* startDirect(runtime);
        yield* expectReport("ImportError");
        expect(requested).not.toHaveBeenCalled();
        yield* write(
          "declaration.ts",
          `import { Table } from "@confect/core"; export default Table.make(() => ({}));`,
        );
        yield* expectReport("RequestRejectedError");
        expect(requested).toHaveBeenCalledTimes(1);
        const generatedTable = yield* exists(
          "confect/_generated/tables/tasks.ts",
        );
        expect(generatedTable).toBe(true);
        for (const name of [
          "convex",
          "confect/_generated/registeredFunctions",
          "confect/_generated/convexSchema.ts",
          "deployment.json",
        ]) {
          const created = yield* exists(name);
          expect(created).toBe(false);
        }
        yield* write(
          "convex/manual.ts",
          `export { revision } from "../bundle-only";`,
        );
        yield* expectReport("ModuleBuildError");
        yield* write("bundle-only.ts", `export const revision = 1;`);
        yield* expectReport("RequestRejectedError");
        yield* write("bundle-only.ts", `export const revision = ;`);
        yield* expectReport("ModuleBuildError");
        expect(requested).toHaveBeenCalledTimes(2);
        yield* write("bundle-only.ts", `export const revision = 2;`);
        yield* expectReport("RequestRejectedError");
        yield* write("convex/second.mjs", `export const added = true;`);
        yield* expectReport("RequestRejectedError");
        expect(requested).toHaveBeenCalledTimes(4);
      }),
    90_000,
  );

  it.effect.each(BinaryConsumer.Runtime.literals)(
    "recovers from a rejected root config and missing local package and alias targets on %s",
    (runtime) =>
      Effect.gen(function* () {
        const { write, startDirect, fileSystem, absolutePath, requested } =
          yield* application;
        yield* write(
          "package.json",
          `{"type":"module","name":"application","imports":{"#policy":"./policies/current.js"},"exports":{"./policy":"./exports/current.js"}}`,
        );
        yield* write(
          "tsconfig.json",
          `{"compilerOptions":{"paths":{"@shared/*":["./preferred/*","./aliases/*"]}}}`,
        );
        const targets = [
          ["#policy", "policies"],
          ["application/policy", "exports"],
          ["@shared/current", "aliases"],
        ] as const;
        for (const [, directory] of targets) {
          yield* fileSystem.makeDirectory(absolutePath(directory));
        }
        yield* fileSystem.makeDirectory(absolutePath("preferred"));
        yield* write(
          "confect/app.ts",
          `import { defineApp } from "convex/server"; export default defineApp();`,
        );
        const config = "convex/convex.config.js";
        yield* write(config, "export default {};");
        const expectReport = yield* startDirect(runtime);
        yield* expectReport("DefinitionOriginError");
        expect(requested).not.toHaveBeenCalled();
        yield* fileSystem.remove(absolutePath(config));
        yield* expectReport("RequestRejectedError");
        for (const [specifier, directory] of targets) {
          yield* write(
            "convex/manual.ts",
            `export { policy } from "${specifier}";`,
          );
          yield* expectReport("ModuleBuildError");
          yield* write(
            `${directory}/current.js`,
            "export const policy = true;",
          );
          yield* expectReport("RequestRejectedError");
        }
        expect(requested).toHaveBeenCalledTimes(4);
        yield* write("preferred/current.ts", "export const policy = ;");
        yield* expectReport("ModuleBuildError");
        expect(requested).toHaveBeenCalledTimes(4);
        yield* write("preferred/current.ts", "export const policy = false;");
        yield* expectReport("RequestRejectedError");
        expect(requested).toHaveBeenCalledTimes(5);
      }),
    90_000,
  );

  it.effect.each(BinaryConsumer.Runtime.literals)(
    "watches literal alias directories and atomically replaced local source links on %s",
    (runtime) =>
      Effect.gen(function* () {
        const { write, startDirect, fileSystem, absolutePath, requested } =
          yield* application;
        yield* write(
          "tsconfig.json",
          `{"compilerOptions":{"paths":{"@policy":["./preferred#blue/current","./fallback/current"]}}}`,
        );
        yield* fileSystem.makeDirectory(absolutePath("preferred#blue"));
        yield* write("fallback/current.ts", "export const policy = true;");
        yield* write("shared/a.js", "export const revision = 1;");
        yield* write("shared/b.js", "export const revision = ;");
        yield* fileSystem.makeDirectory(absolutePath("staged"));
        const current = absolutePath("shared/current.js");
        yield* fileSystem.symlink(absolutePath("shared/a.js"), current);
        const imports = [
          ["explicit", "current.js"],
          ["extensionless", "current"],
          ["suffix", "current.js?raw#blue"],
        ] as const;
        for (const [form] of imports) {
          yield* fileSystem.symlink(
            absolutePath("shared/b.js"),
            absolutePath(`staged/${form}-invalid`),
          );
          yield* fileSystem.symlink(
            absolutePath("shared/a.js"),
            absolutePath(`staged/${form}-valid`),
          );
        }
        const entry = (specifier: string) =>
          write(
            "convex/manual.ts",
            `export { policy } from "@policy"; export { revision } from "../shared/${specifier}";`,
          );
        yield* entry(imports[0][1]);
        const expectReport = yield* startDirect(runtime);
        yield* expectReport("RequestRejectedError");
        yield* write("preferred#blue/current.ts", "export const policy = ;");
        yield* expectReport("ModuleBuildError");
        yield* write(
          "preferred#blue/current.ts",
          "export const policy = false;",
        );
        yield* expectReport("RequestRejectedError");
        for (const [form, specifier] of imports) {
          if (form !== "explicit") {
            yield* entry(specifier);
            yield* expectReport("RequestRejectedError");
          }
          yield* fileSystem.rename(
            absolutePath(`staged/${form}-invalid`),
            current,
          );
          yield* expectReport("ModuleBuildError");
          yield* fileSystem.rename(
            absolutePath(`staged/${form}-valid`),
            current,
          );
          yield* expectReport("RequestRejectedError");
        }
        expect(requested).toHaveBeenCalledTimes(7);
      }),
    90_000,
  );

  it.effect.each(BinaryConsumer.Runtime.literals)(
    "retries a handwritten isolate when its browser replacement appears on %s",
    (runtime) =>
      Effect.gen(function* () {
        const { write, startDirect, fileSystem, absolutePath, requested } =
          yield* application;
        yield* write(
          "package.json",
          `{"type":"module","browser":{"effect":"./policies/current.js"}}`,
        );
        yield* fileSystem.makeDirectory(absolutePath("policies"));
        yield* write("convex/manual.ts", `export { policy } from "effect";`);
        const expectReport = yield* startDirect(runtime);
        yield* expectReport("ModuleBuildError");
        expect(requested).not.toHaveBeenCalled();
        yield* write("policies/current.js", "export const policy = true;");
        yield* expectReport("RequestRejectedError");
        expect(requested).toHaveBeenCalledTimes(1);
      }),
    60_000,
  );

  it.effect.each(BinaryConsumer.Runtime.literals)(
    "retries after removing extensionless blockers and newly diagnosed import shadows on %s",
    (runtime) =>
      Effect.gen(function* () {
        const { write, startDirect, fileSystem, absolutePath, requested } =
          yield* application;
        const table = `import { Table } from "@confect/core"; export default Table.make(() => ({}));`;
        yield* fileSystem.makeDirectory(absolutePath("convex"));
        yield* write("confect/tables/a.ts", table);
        yield* write("confect/tables/a.tsx", "");
        yield* write("confect/tables/b.tsx", "");
        const blocker = "confect/_generated/convexSchema";
        yield* write(blocker, "");
        const expectReport = yield* startDirect(runtime);
        yield* expectReport("a.tsx");
        yield* write("confect/tables/b.ts", table);
        yield* fileSystem.remove(absolutePath("confect/tables/a.tsx"));
        yield* expectReport("b.tsx");
        yield* fileSystem.remove(absolutePath("confect/tables/b.tsx"));
        yield* expectReport("convexSchema");
        expect(requested).not.toHaveBeenCalled();
        yield* fileSystem.remove(absolutePath(blocker));
        yield* expectReport("RequestRejectedError");
        expect(requested).toHaveBeenCalledTimes(1);
      }),
    90_000,
  );

  it.effect(
    "builds offline without a functions directory and never clobbers an existing file",
    () =>
      Effect.gen(function* () {
        const {
          fileSystem,
          run,
          exists,
          write,
          read,
          absolutePath,
          requested,
        } = yield* application;
        const help = yield* run(["build", "--help"], {});
        expect(help.status).toBe(0);
        expect(help.output).toMatch(/server\s+code\s+and\s+source\s+maps/u);
        expect(help.output).toMatch(/deployment\s+job/u);
        expect(help.output).toMatch(/Windows.*private\s+directory/su);
        const saved = yield* run(build, {});
        assert.strictEqual(saved.status, 0, saved.output);
        const artifactBytes = yield* fileSystem.readFile(
          absolutePath("deployment.json"),
        );
        const artifact = yield* Artifact.decode(artifactBytes);
        const encoded = yield* Artifact.encode(artifact);
        expect(NodeBuffer.Buffer.compare(artifactBytes, encoded)).toBe(0);
        expect(saved.output).toContain("Saved artifact deployment.json");
        expect(saved.output).toContain(artifact.digest);
        expect(saved.output).toContain("Confect build runtime: Node.js");
        if (process.platform !== "win32") {
          const info = yield* fileSystem.stat(absolutePath("deployment.json"));
          expect(info.mode & 0o777).toBe(0o600);
        }
        yield* write("previous.json", "preserve");
        const conflict = yield* run([...build, "--out", "previous.json"]);
        expect(conflict.status).toBe(1);
        expect(conflict.output).toContain("new file");
        const previous = yield* read("previous.json");
        expect(previous).toBe("preserve");
        for (const directory of ["convex", "confect/_generated"]) {
          const created = yield* exists(directory);
          expect(created).toBe(false);
        }
        expect(requested).not.toHaveBeenCalled();
      }),
    30_000,
  );

  it.effect(
    "requires both environment variables and rejects malformed artifacts without building or uploading",
    () =>
      Effect.gen(function* () {
        const { run, write, requested, url, fileSystem, absolutePath } =
          yield* application;
        const help = yield* run(["deploy", "--help"], {});
        expect(help.status).toBe(0);
        expect(help.output).toMatch(/Optional\s+check:.*CONFECT_DEPLOY_URL/su);
        expect(help.output).toContain("CONFECT_DEPLOY_KEY");
        yield* write("bad.json", "private-source-literal");
        const args = [...deploy, "--artifact", "bad.json"];
        const rejected = Effect.fnUntraced(function* (
          command: ReadonlyArray<string>,
          diagnostic: string,
          environment?: Readonly<Record<string, string>>,
        ) {
          const failure = yield* run(command, environment);
          expect(failure.status).toBe(1);
          expect(failure.output).not.toContain("Confect build runtime:");
          expect(failure.output).toContain(diagnostic);
        });
        for (const command of [deploy, args]) {
          yield* rejected(command, "CONFECT_DEPLOY_URL", {});
          yield* rejected([...command, "--url", url], "CONFECT_DEPLOY_URL", {
            CONFECT_DEPLOY_KEY: syntheticKey,
            CONVEX_SELF_HOSTED_URL: url,
          });
          yield* rejected(command, "CONFECT_DEPLOY_KEY", {
            CONFECT_DEPLOY_URL: url,
            CONVEX_DEPLOY_KEY: syntheticKey,
            CONVEX_SELF_HOSTED_ADMIN_KEY: syntheticKey,
          });
        }
        yield* rejected(args, "InvalidTargetError", {
          CONFECT_DEPLOY_URL: url,
          CONFECT_DEPLOY_KEY: `${syntheticKey} invalid`,
        });
        yield* rejected([...args, "--url", `${url}/`], "Refusing deployment");
        yield* rejected(
          [...deploy, "--artifact", "missing.json"],
          "Cannot read --artifact",
        );
        yield* rejected(args, "InvalidArtifactError");
        yield* fileSystem.writeFile(
          absolutePath("bad.json"),
          Uint8Array.of(0xff),
        );
        yield* rejected(args, "Supply the original UTF-8 file");
        yield* write(
          "bad.json",
          `{"digest":"${String.repeat("0", 64)}","contents":{"version":2}}`,
        );
        yield* rejected(args, "UnsupportedVersionError");
        yield* rejected([...build, "--watch"], "--watch requires");
        yield* rejected(
          ["build", "--target", "convex", "--out", "bad.json"],
          "--out requires",
        );
        expect(requested).not.toHaveBeenCalled();
      }),
    30_000,
  );

  it.effect(
    "retains migration diagnostics and never falls back to a partial app",
    () =>
      Effect.gen(function* () {
        const { run, write, exists, requested } = yield* application;
        yield* write("package.json", "{}");
        for (const command of [build, deploy]) {
          const failure = yield* run(command);
          expect(failure.status).toBe(1);
          expect(failure.output).toContain("PackageTypeError");
          expect(failure.output).toContain(`"type": "module"`);
        }
        yield* write("package.json", `{"type":"module"}`);
        yield* write("convex.json", `{"node":{"nodeVersion":"latest"}}`);
        for (const command of [build, deploy]) {
          const failure = yield* run(command);
          expect(failure.status).toBe(1);
          expect(failure.output).toContain("DeploymentConfigurationError");
        }
        const saved = yield* exists("deployment.json");
        expect(saved).toBe(false);
        expect(requested).not.toHaveBeenCalled();
      }),
    30_000,
  );

  it.effect(
    "never overrides the configured origin and redacts rejected source and saved pushes with or without --url",
    () =>
      Effect.gen(function* () {
        const { run, write, requested, url, fileSystem, absolutePath } =
          yield* application;
        const artifactPath = "private artifact.json";
        yield* write(
          "convex/private.ts",
          `export const value = "private-source-literal";`,
        );
        const saved = yield* run([...build, "--out", artifactPath]);
        assert.strictEqual(saved.status, 0, saved.output);
        const artifactBytes = yield* fileSystem.readFile(
          absolutePath(artifactPath),
        );
        const text = new TextDecoder().decode(artifactBytes);
        assert.isTrue(String.includes(text, "private-source-literal"));
        assert.isFalse(String.includes(text, syntheticKey));
        assert.isFalse(String.includes(text, url));
        const fromArtifact = [...deploy, "--artifact", artifactPath];
        const wrongTarget = yield* run([...fromArtifact, "--url", url], {
          CONFECT_DEPLOY_URL: "http://127.0.0.1:1",
          CONFECT_DEPLOY_KEY: syntheticKey,
        });
        expect(wrongTarget.status).toBe(1);
        expect(wrongTarget.output).toContain("Refusing deployment");
        for (const command of [deploy, fromArtifact]) {
          for (const assertion of ["", "not-an-origin", `${url}/`]) {
            const refusal = yield* run([...command, "--url", assertion]);
            expect(refusal.status).toBe(1);
            expect(refusal.output).toContain("Refusing deployment");
            expect(refusal.output).not.toContain("Confect build runtime:");
          }
        }
        expect(requested).not.toHaveBeenCalled();
        for (const command of [deploy, fromArtifact]) {
          for (const args of [command, [...command, "--url", url]]) {
            const failure = yield* run(args);
            expect(failure.status).toBe(1);
            expect(failure.output).toContain("RequestRejectedError");
            expect(failure.output).toContain("HTTP 403");
            expect(failure.output).not.toContain("Committed artifact");
          }
        }
        expect(requested).toHaveBeenCalledTimes(4);
      }),
    40_000,
  );
});
