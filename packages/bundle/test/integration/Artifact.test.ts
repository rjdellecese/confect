import { Artifact, Bundle } from "@confect/bundle";
import { Project } from "@confect/compiler";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as String from "effect/String";
import * as ProjectFixture from "../../../compiler/test/ProjectFixture";

const build = Effect.gen(function* () {
  const { writeFile, packageRoot } = yield* ProjectFixture.make;
  for (const [name, source] of Record.toEntries({
    "convex.json": `{"functions":"./backend/functions/","node":{"nodeVersion":"24","defaultMemoryMb":512}}`,
    "backend/confect/auth.ts": `import { AsyncLocalStorage } from "node:async_hooks";
      export default { providers: [], AsyncLocalStorage };`,
    "backend/confect/crons.ts": `import { cronJobs } from "convex/server"; export default cronJobs();`,
    "backend/confect/http.ts": `import { httpRouter } from "convex/server"; export default httpRouter();`,
    "backend/functions/task.ts": `"use node";
      import { action } from "./_generated/server";
      export const task = action({handler: async () => (await import("../lazy")).value});`,
    "backend/lazy.ts": `"use node"; import { basename } from "node:path"; export const value = basename("task");`,
    "backend/functions/list.ts": `import { query } from "./_generated/server"; export const list = query({handler: () => []});`,
  })) {
    yield* writeFile(name, source);
  }
  const project = yield* Project.discover(packageRoot);
  const projectBundle = yield* Bundle.fromProject(project);
  const artifact = yield* Artifact.fromProjectBundle(projectBundle);
  const encoded = yield* Artifact.encode(artifact);
  expect(String.includes(encoded, packageRoot)).toBe(false);
  expect(
    /compiler project|dependencyPaths|warnings|sourcesContent/u.test(encoded),
  ).toBe(false);
  return { encoded, digest: artifact.digest };
});

layer(NodeServices.layer)("Artifact", (it) => {
  it.effect(
    "reproduces the complete artifact in a second root and reads it without either checkout",
    () =>
      Effect.gen(function* () {
        const first = yield* Effect.scoped(build);
        const second = yield* Effect.scoped(build);
        expect(first.digest).toBe(second.digest);
        expect(first.encoded === second.encoded).toBe(true);
        const artifact = yield* Artifact.decode(first.encoded);
        const { options, modules } = artifact.contents;
        expect(artifact.digest).toBe(first.digest);
        expect(options.functionsDirectory).toBe("backend/functions");
        expect(options.nodeVersion).toBe("24");
        expect(options.nodeDefaultMemoryMb).toBe(512);
        expect(options.externalPackages).toEqual([]);
        for (const role of [
          "schema",
          "auth",
          "http",
          "crons",
          "chunk",
          "functions",
        ]) {
          expect(Array.some(modules, (module) => module.role === role)).toBe(
            true,
          );
        }
        expect(
          Array.some(
            modules,
            (module) =>
              module.path === "task.js" &&
              module.runtime === "Node" &&
              module.dynamicImports.length === 1,
          ),
        ).toBe(true);
      }),
    60_000,
  );

  it.effect(
    "rejects unsupported direct build settings instead of dropping them",
    () =>
      Effect.gen(function* () {
        const { writeFile, packageRoot } = yield* ProjectFixture.make;
        for (const config of [
          `{"node":{"nodeVersion":"latest"}}`,
          `{"node":{"defaultMemoryMb":1024}}`,
          `{"node":{"unexpected":true}}`,
          `{"node":{"externalPackages":["*"]}}`,
          `{"node":{"externalPackages":["convex"]}}`,
          `{"node":{"externalPackages":["node:fs"]}}`,
          `{"bundler":{"includeSourcesContent":true}}`,
          `{"authKit":{}}`,
          `{"unexpected":"sensitive"}`,
        ]) {
          yield* writeFile("convex.json", config);
          const project = yield* Project.discover(packageRoot);
          const failure = yield* Effect.flip(Bundle.fromProject(project));
          expect(Bundle.DeploymentConfigurationError.is(failure)).toBe(true);
          expect(String.includes(failure.message, "sensitive")).toBe(false);
        }
      }),
  );
});
