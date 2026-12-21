import { ConvexModules, Evaluation, Helpers, Project } from "@confect/compiler";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, expectTypeOf, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as String from "effect/String";
import * as ProjectFixture from "../ProjectFixture";

const render = (packageRoot: string) =>
  Project.discover(packageRoot).pipe(
    Effect.flatMap(Helpers.fromProject),
    Effect.flatMap(Helpers.validate),
    Effect.flatMap(ConvexModules.fromValidated),
  );

const groupProject = Effect.fn("ConvexModulesTest.groupProject")(function* (
  groupName: string,
  functionName = "run",
) {
  const fixture = yield* ProjectFixture.make;
  const segments = String.split(groupName, "/");
  const groupStem = Array.lastNonEmpty(segments);
  const prefix =
    segments.length === 1 ? "./" : String.repeat("../", segments.length - 1);
  yield* fixture.writeFile(
    `confect/${groupName}.spec.ts`,
    `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
export default GroupSpec.make({ experimental_reuseContext: true })
  .addFunction(FunctionSpec.publicAction({ name: "${functionName}", returns: () => Schema.Null }));`,
  );
  yield* fixture.writeFile(
    `confect/${groupName}.impl.ts`,
    `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "${prefix}_generated/server";
import groupSpec from "./${groupStem}.spec";
export default GroupImpl.make(groupSpec).pipe(
  Layer.provide(FunctionImpl.make(groupSpec, "${functionName}", () => Effect.succeed(null))),
  GroupImpl.finalize,
);`,
  );
  return fixture;
});

layer(NodeServices.layer)("ConvexModules", (it) => {
  it.effect.each(["node", "bun"] as const)(
    "loads isolated registrations and deployment roots without tree shaking on %s",
    (runtime) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        yield* ProjectFixture.checkCommand(runtime, [
          ...(runtime === "node"
            ? ["--import=tsx"]
            : ["--no-env-file", "--no-install"]),
          path.join(import.meta.dirname, "render.ts"),
        ]);
      }),
    60_000,
  );

  it.effect(
    "emits an empty deployment schema but no empty registry or wrapper",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile } = yield* ProjectFixture.make;
        yield* writeFile(
          "confect/empty.spec.ts",
          `import { GroupSpec } from "@confect/core"; export default GroupSpec.make();`,
        );
        yield* writeFile(
          "confect/empty.impl.ts",
          `import groupSpec from "./empty.spec";
import { GroupImpl } from "./_generated/server";
export default GroupImpl.finalize(GroupImpl.make(groupSpec));`,
        );
        const rendered = yield* render(packageRoot);
        expect(Array.map(rendered.modules, ({ role }) => role)).toEqual([
          "convexSchema",
          "schema",
        ]);
        expect(rendered.modules[0].imports).toHaveLength(1);
      }),
  );

  it.effect(
    "reports ineffective reuse and keeps action registries independent of tables",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath } = yield* groupProject("a/b/jobs");
        const rendered = yield* render(packageRoot);
        expect(rendered.actionOnlySpecsWithContextReuse).toMatchObject([
          { absoluteFilePath: absolutePath("confect/a/b/jobs.spec.ts") },
        ]);
        expect(rendered.dependencyPaths).toContain(
          absolutePath("convex/a/convex.config.ts"),
        );
        expect(rendered.dependencyPaths).toContain(
          absolutePath("convex/a/b/convex.config.ts"),
        );
        const registry = Array.findFirst(
          rendered.modules,
          ({ role }) => role === "registration",
        );
        expect(registry).toMatchObject({
          value: { functionDeclarations: [{ functionType: "action" }] },
        });
        expect(
          Array.some(rendered.modules, ({ sourceText }) =>
            String.includes(sourceText, "tableNames"),
          ),
        ).toBe(false);
      }),
  );

  it.effect(
    "rejects a root module under a nested component without executing its definition",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* groupProject("nested/queue/jobs");
        yield* writeFile("convex/nested/convex.config.ts");
        const error = yield* Effect.flip(render(packageRoot));
        expect(ConvexModules.ComponentOwnershipError.is(error)).toBe(true);
        expect(error).toMatchObject({
          groupSpec: {
            absoluteFilePath: absolutePath("confect/nested/queue/jobs.spec.ts"),
          },
          componentDefinitionPath: absolutePath(
            "convex/nested/convex.config.ts",
          ),
        });
      }),
  );

  it.effect(
    "rejects case-folded collisions between generated table paths",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* ProjectFixture.make;
        for (const tablePath of ["a/notes", "b/NOTES"]) {
          yield* writeFile(
            `confect/tables/${tablePath}.ts`,
            `import { Table } from "@confect/core";
export default Table.make(() => { throw new Error("forced"); });`,
          );
        }
        const error = yield* Effect.flip(render(packageRoot));
        expect(ConvexModules.OutputCollisionError.is(error)).toBe(true);
        expect(error).toMatchObject({
          firstFilePath: absolutePath("confect/_generated/tables/notes.ts"),
          secondFilePath: absolutePath("confect/_generated/tables/NOTES.ts"),
        });
      }),
  );

  it.effect.each([
    "_system/nested",
    "_deps/queryJobs",
    "actions/jobs",
    "jobs$",
    String.repeat("x", 62),
  ])(
    "rejects an unusable Convex path %s rather than changing the identity",
    (groupName) =>
      Effect.gen(function* () {
        const { packageRoot } = yield* groupProject(groupName);
        const error = yield* Effect.flip(render(packageRoot));
        expect(ConvexModules.InvalidModulePathError.is(error)).toBe(true);
        expect(error).toMatchObject({ groupName });
      }),
  );

  it.effect(
    "rejects a function that would overwrite the context reuse flag",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath } = yield* groupProject(
          "jobs",
          "experimental_reuseContext",
        );
        const error = yield* Effect.flip(render(packageRoot));
        expect(ConvexModules.ContextReuseCollisionError.is(error)).toBe(true);
        expect(error).toMatchObject({
          groupSpec: { absoluteFilePath: absolutePath("confect/jobs.spec.ts") },
        });
      }),
  );

  it.effect.each(["$job", "_", String.repeat("x", 65)])(
    "rejects unusable exports named %s",
    (functionName) =>
      Effect.gen(function* () {
        const { packageRoot } = yield* groupProject("jobs", functionName);
        const error = yield* Effect.flip(render(packageRoot));
        expect(ConvexModules.InvalidFunctionNameError.is(error)).toBe(true);
        expect(error).toMatchObject({ functionName });
      }),
  );

  it.effect("rejects a mixed-runtime Spec before loading its Impl", () =>
    Effect.gen(function* () {
      const { packageRoot, writeFile, absolutePath } =
        yield* groupProject("jobs");
      yield* writeFile(
        "confect/jobs.spec.ts",
        `import { FunctionSpec, GroupSpec } from "@confect/core";
export default GroupSpec.make().addFunction(FunctionSpec.convexPublicQuery()("read"))
  .addFunction(FunctionSpec.publicNodeAction({ name: "run", returns: () => { throw new Error("forced"); } }));`,
      );
      const error = yield* Effect.flip(render(packageRoot));
      expect(Evaluation.InvalidExportError.is(error)).toBe(true);
      expect(error).toMatchObject({
        inspectableSource: {
          absoluteFilePath: absolutePath("confect/jobs.spec.ts"),
        },
      });
    }),
  );

  it.effect(
    "checks shared and deferred value imports even when a Node provider reaches them first",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* groupProject("jobs");
        yield* writeFile(
          "confect/dependencies.nodeAction.ts",
          `import "./shared"; export default {};`,
        );
        yield* writeFile(
          "confect/shared.ts",
          `export const load = () => import("./deferred");`,
        );
        yield* writeFile(
          "confect/deferred.ts",
          `import "node:fs"; throw new Error("executed");`,
        );
        yield* writeFile(
          "confect/http.ts",
          `import "./shared"; export default {};`,
        );
        const error = yield* Effect.flip(render(packageRoot));
        expect(ConvexModules.NodeDependencyError.is(error)).toBe(true);
        expect(error).toMatchObject({
          rootFilePath: absolutePath("confect/http.ts"),
          absoluteFilePath: absolutePath("confect/deferred.ts"),
          requirement: { _tag: "Import", moduleSpecifier: "node:fs", line: 1 },
        });
      }),
  );

  it.effect(
    "rejects Node-only dependencies of deployment schemas and shared providers",
    () =>
      Effect.gen(function* () {
        const { packageRoot, writeFile, absolutePath } =
          yield* groupProject("jobs");
        yield* writeFile(
          "confect/dependencies.ts",
          `import "./dependencies.nodeAction"; export default {};`,
        );
        yield* writeFile(
          "confect/dependencies.nodeAction.ts",
          `export default {};`,
        );
        const providerError = yield* Effect.flip(render(packageRoot));
        expect(providerError).toMatchObject({
          _tag: "NodeDependencyError",
          requirement: { _tag: "NodeSource" },
        });
        yield* writeFile(
          "confect/tables/jobs.ts",
          `import "../fields";
import { Table } from "@confect/core";
export default Table.make(() => { throw new Error("forced"); });`,
        );
        yield* writeFile("confect/fields.ts", `"use node";`);
        const tableError = yield* Effect.flip(render(packageRoot));
        expect(tableError).toMatchObject({
          _tag: "NodeDependencyError",
          absoluteFilePath: absolutePath("confect/fields.ts"),
          requirement: { _tag: "Directive" },
        });
      }),
  );

  it("keeps Node functions action-only and special entries on the isolate", () => {
    type Module = ConvexModules.ConvexModule;
    type NodeModule = Extract<Module, { runtime: "Node" }>;
    expectTypeOf<
      Extract<Module, { role: "functions" }>["runtime"]
    >().toEqualTypeOf<"Convex" | "Node">();
    expectTypeOf<
      Extract<Module, { role: "schema" }>["runtime"]
    >().toEqualTypeOf<"Convex">();
    expectTypeOf<
      NodeModule["functionDeclarations"][number]["functionType"]
    >().toEqualTypeOf<"action">();
    expectTypeOf<NodeModule["reuseContext"]>().toEqualTypeOf<false>();
    expectTypeOf<NodeModule["role"]>().toEqualTypeOf<
      "registration" | "functions"
    >();
    expectTypeOf<Omit<Module, never>>().not.toMatchTypeOf<Module>();
  });
});
