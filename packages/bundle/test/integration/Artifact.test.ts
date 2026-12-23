import { Artifact, Bundle } from "@confect/bundle";
import { Project } from "@confect/compiler";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as ProjectFixture from "../../../compiler/test/ProjectFixture";
import * as ExternalPackages from "./externalPackages";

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
    "round-trips an installed component version with build metadata",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile } = yield* ProjectFixture.make;
        yield* writeFile(
          "node_modules/@fixture/cache/package.json",
          `{"name":"@fixture/cache","type":"module","version":"1.0.0+build.1","exports":{"./convex.config":"./convex.config.js"}}`,
        );
        yield* writeFile(
          "node_modules/@fixture/cache/convex.config.js",
          `import {defineComponent} from "convex/server"; export default defineComponent("cache");`,
        );
        yield* writeFile(
          "convex/convex.config.ts",
          `import {defineApp} from "convex/server"; import cache from "@fixture/cache/convex.config";
         const app = defineApp(); app.use(cache); export default app;`,
        );
        const project = yield* Project.discover(packageRoot);
        const projectBundle = yield* Bundle.fromProject(project);
        const artifact = yield* Artifact.fromProjectBundle(projectBundle);
        const text = yield* Artifact.encode(artifact);
        const decoded = yield* Artifact.decode(text);
        expect(decoded.contents.components[0].definitionPath).toBe(
          "npm/%40fixture%2Fcache@1.0.0%2Bbuild.1",
        );
      }),
  );
  it.effect(
    "pins only matching Node installations and recursively eligible peers and optionals",
    () =>
      Effect.gen(function* () {
        const { writeFile, packageRoot, absolutePath } =
          yield* ExternalPackages.fixture;
        for (const { allowed, expected } of ExternalPackages.cases) {
          const config = yield* Schema.encodeEffect(
            Schema.fromJsonString(Schema.Unknown),
          )({ node: { externalPackages: allowed } });
          yield* writeFile("convex.json", config);
          const project = yield* Project.discover(packageRoot);
          const projectBundle = yield* Bundle.fromProject(project);
          const artifact = yield* Artifact.fromProjectBundle(projectBundle);
          const text = yield* Artifact.encode(artifact);
          const decoded = yield* Artifact.decode(text);
          const pins = decoded.contents.options.externalPackages;
          expect(String.includes(text, "marker-should-not-run")).toBe(false);
          expect(
            Array.map(pins, ({ name, version }) => `${name}@${version}`),
          ).toEqual(expected);
          expect(String.includes(text, "isolate-only-bundled")).toBe(true);
          expect(String.includes(text, "main-bundled")).toBe(
            allowed.length === 0,
          );
          expect(String.includes(text, "nested-install")).toBe(
            !Array.contains(allowed, "*"),
          );
          expect(String.includes(text, "nested-only")).toBe(
            !Array.contains(allowed, "*"),
          );
          expect(String.includes(text, "workspace-pkg-bundled")).toBe(true);
          if (Array.contains(allowed, "peer") || Array.contains(allowed, "*")) {
            expect(projectBundle.dependencyPaths).toContain(
              absolutePath("node_modules/peer/package.json"),
            );
            expect(
              Array.some(
                pins,
                (pin) =>
                  pin.name === "peer" &&
                  !pin.imported &&
                  Array.contains(pin.dependencies, "optional"),
              ),
            ).toBe(true);
          }
        }
        yield* writeFile(
          "node_modules/peer/package.json",
          `{"version":"latest"}`,
        );
        const project = yield* Project.discover(packageRoot);
        const failure = yield* Effect.flip(Bundle.fromProject(project));
        expect(Bundle.ExternalManifestError.is(failure)).toBe(true);
      }),
    60_000,
  );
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
          `{"node":{"externalPackages":[1]}}`,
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
