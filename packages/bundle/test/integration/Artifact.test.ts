import * as NodeBuffer from "node:buffer";
import * as NodeUrl from "node:url";
import { Artifact, ProjectBundle } from "@confect/bundle";
import { Project } from "@confect/compiler";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Base64 from "effect/encoding/Base64";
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
  const projectBundle = yield* ProjectBundle.fromProject(project);
  const artifact = yield* Artifact.fromProjectBundle(projectBundle);
  const artifactBytes = yield* Artifact.encode(artifact);
  const text = new TextDecoder().decode(artifactBytes);
  expect(String.includes(text, packageRoot)).toBe(false);
  expect(
    /compiler project|dependencyPaths|warnings|sourcesContent/u.test(text),
  ).toBe(false);
  return { artifactBytes, digest: artifact.digest };
});

layer(NodeServices.layer)("Artifact", (it) => {
  it.effect("removes source labels without changing template data", () =>
    Effect.gen(function* () {
      const { packageRoot, writeFile } = yield* ProjectFixture.make;
      yield* writeFile(
        "convex/labels.ts",
        `// @license Example license
        // @preserve Example notice
        import { queryGeneric } from "convex/server";
        export const read = queryGeneric({
          handler: () => String.raw\`first
// a line inside a template
last\`
        });`,
      );
      const project = yield* Project.discover(packageRoot);
      const projectBundle = yield* ProjectBundle.fromProject(project);
      const artifact = yield* Artifact.fromProjectBundle(projectBundle);
      const sources = Array.map(
        artifact.contents.modules,
        (module) => module.source,
      );
      expect(
        Array.some(sources, String.includes("// a line inside a template")),
      ).toBe(true);
      expect(
        Array.some(sources, String.includes("// @license Example license")),
      ).toBe(true);
      expect(
        Array.some(sources, String.includes("// @preserve Example notice")),
      ).toBe(true);
      expect(Array.some(sources, String.includes("// convex/labels.ts"))).toBe(
        false,
      );
    }),
  );

  it.effect("prunes a lazy split entry left behind by tree shaking", () =>
    Effect.gen(function* () {
      const { packageRoot, writeFile } = yield* ProjectFixture.make;
      yield* writeFile(
        "convex/read.ts",
        `import { queryGeneric } from "convex/server";
        import { value } from "../helper"; export const read = queryGeneric({ handler: () => value });`,
      );
      yield* writeFile(
        "helper.ts",
        `export const value = 3; export const unused = () => import("./dead");`,
      );
      yield* writeFile("dead.ts", `export const unused = "unreachable-lazy";`);
      const project = yield* Project.discover(packageRoot);
      const projectBundle = yield* ProjectBundle.fromProject(project);
      expect(
        Array.some(projectBundle.root.modules, (module) =>
          String.includes(module.source, "unreachable-lazy"),
        ),
      ).toBe(true);
      const artifact = yield* Artifact.fromProjectBundle(projectBundle);
      const artifactBytes = yield* Artifact.encode(artifact);
      const text = new TextDecoder().decode(artifactBytes);
      expect(String.includes(text, "unreachable-lazy")).toBe(false);
      yield* Artifact.decode(artifactBytes);
    }),
  );
  it.effect(
    "normalizes upstream original sources and the chunk names they affect",
    () =>
      Effect.gen(function* () {
        const { writeFile, absolutePath } = yield* ProjectFixture.make;
        const original = NodeUrl.pathToFileURL(
          absolutePath("private-home/src/file.ts"),
        ).href;
        for (const scope of ["@license", "@preserve"]) {
          yield* writeFile(
            `node_modules/${scope}/tools/package.json`,
            `{"name":"${scope}/tools","type":"module","main":"index.js"}`,
          );
          yield* writeFile(
            `node_modules/${scope}/tools/index.js`,
            `export default globalThis["${scope}"];`,
          );
        }
        const saved = yield* Effect.forEach(
          [
            ["near", original],
            ["other/deeper/checkout", original],
            ["webpack", "webpack://private-home/src/file.ts"],
          ] as const,
          ([directory, source]) =>
            Effect.gen(function* () {
              yield* writeFile(
                `${directory}/package.json`,
                `{"type":"module"}`,
              );
              yield* writeFile(`${directory}/tsconfig.json`, `{}`);
              yield* writeFile(
                `${directory}/confect/auth.ts`,
                `export default { providers: [] };`,
              );
              for (const name of ["read", "other"]) {
                yield* writeFile(
                  `${directory}/convex/${name}.ts`,
                  `import { queryGeneric } from "convex/server";
                  import license from "@license/tools";
                  import preserve from "@preserve/tools";
                  import value from "mapped";
                  export const read = queryGeneric({handler:()=>[value, license, preserve]});`,
                );
              }
              yield* writeFile(
                `${directory}/node_modules/mapped/package.json`,
                `{"name":"mapped","type":"module","main":"index.js"}`,
              );
              const raw = yield* Schema.encodeEffect(
                Schema.fromJsonString(Schema.Unknown),
              )({ version: 3, sources: [source], names: [], mappings: "AAAA" });
              yield* writeFile(
                `${directory}/node_modules/mapped/index.js`,
                `export default globalThis.value;\n//# sourceMappingURL=data:application/json;base64,${Base64.encode(raw)}`,
              );
              const project = yield* Project.discover(absolutePath(directory));
              const projectBundle = yield* ProjectBundle.fromProject(project);
              expect(
                Array.some(
                  projectBundle.root.modules,
                  (module) =>
                    module.role === "chunk" &&
                    String.includes(module.sourceMap, "private-home"),
                ),
              ).toBe(true);
              const artifact = yield* Artifact.fromProjectBundle(projectBundle);
              expect(
                Array.some(artifact.contents.modules, (module) =>
                  /node_modules\/@(?:license|preserve)\/tools/u.test(
                    module.source,
                  ),
                ),
              ).toBe(false);
              const artifactBytes = yield* Artifact.encode(artifact);
              const text = new TextDecoder().decode(artifactBytes);
              expect(String.includes(text, "private-home")).toBe(false);
              const decoded = yield* Artifact.decode(artifactBytes);
              return decoded.digest;
            }),
          { concurrency: 1 },
        );
        expect(Array.dedupe(saved).length).toBe(1);
      }),
    60_000,
  );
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
        const projectBundle = yield* ProjectBundle.fromProject(project);
        const artifact = yield* Artifact.fromProjectBundle(projectBundle);
        const artifactBytes = yield* Artifact.encode(artifact);
        const decoded = yield* Artifact.decode(artifactBytes);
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
          const projectBundle = yield* ProjectBundle.fromProject(project);
          const artifact = yield* Artifact.fromProjectBundle(projectBundle);
          const artifactBytes = yield* Artifact.encode(artifact);
          const text = new TextDecoder().decode(artifactBytes);
          const decoded = yield* Artifact.decode(artifactBytes);
          const pins = decoded.contents.options.externalPackages;
          expect(String.includes(text, "marker-should-not-run")).toBe(false);
          expect(
            Array.some(
              decoded.contents.modules,
              (module) =>
                module.runtime === "Node" &&
                Array.some(
                  module.externalPackages,
                  (name) => name === "required",
                ),
            ),
          ).toBe(Array.contains(expected, "required@1.0.0"));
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
                  Array.some(pin.dependencies, (name) => name === "optional"),
              ),
            ).toBe(true);
          }
        }
        yield* writeFile(
          "node_modules/peer/package.json",
          `{"version":"latest"}`,
        );
        const project = yield* Project.discover(packageRoot);
        const failure = yield* Effect.flip(ProjectBundle.fromProject(project));
        expect(ProjectBundle.ExternalManifestError.is(failure)).toBe(true);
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
        expect(
          NodeBuffer.Buffer.compare(first.artifactBytes, second.artifactBytes),
        ).toBe(0);
        const artifact = yield* Artifact.decode(first.artifactBytes);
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
          const failure = yield* Effect.flip(
            ProjectBundle.fromProject(project),
          );
          expect(ProjectBundle.DeploymentConfigurationError.is(failure)).toBe(
            true,
          );
          expect(String.includes(failure.message, "sensitive")).toBe(false);
        }
      }),
  );
});
