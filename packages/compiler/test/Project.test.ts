import { Project } from "@confect/compiler";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, expectTypeOf, test, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Match from "effect/Match";
import * as String from "effect/String";
import * as ProjectFixture from "./ProjectFixture";

test("distinguishes discovered names, directories and source identities", () => {
  expectTypeOf<Project.Group["groupName"]>().not.toExtend<
    Project.Table["tableName"]
  >();
  expectTypeOf<Project.Project["confectDirectory"]>().not.toExtend<
    Project.Project["functionsDirectory"]
  >();
  expectTypeOf<Project.Group["groupImpl"]["logicalModulePath"]>().not.toExtend<
    Project.Project["dependencyPaths"][number]
  >();
  expectTypeOf<string>().not.toExtend<
    Project.Project["dependencyPaths"][number]
  >();
});

layer(NodeServices.layer)("Project.discover", (it) => {
  it.effect(
    "rejects indeterminate inputs but skips excluded source trees",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, fileSystem } =
          yield* ProjectFixture.make;
        for (const name of ["_generated", "node_modules", "middleware"]) {
          yield* fileSystem.symlink(
            packageRoot,
            absolutePath(`confect/${name}`),
          );
        }
        const project = yield* Project.discover(packageRoot);
        expect(project.groups).toEqual([]);
        const error = yield* Project.discover(packageRoot).pipe(
          Effect.updateService(FileSystem.FileSystem, (service) => ({
            ...service,
            readDirectoryEntries: (directory) =>
              directory === absolutePath("confect")
                ? Effect.succeed([{ name: "auth.ts", type: "Unknown" }])
                : service.readDirectoryEntries(directory),
          })),
          Effect.flip,
        );
        expect(Project.UnsupportedSourceEntryError.is(error)).toBe(true);
        expect(error.dependencyPaths).toEqual([
          absolutePath("confect/auth.ts"),
        ]);
      }),
  );

  it.effect("requires ESM in the app, not its enclosing repository", () =>
    Effect.gen(function* () {
      const { packageRoot, absolutePath, writeFile } =
        yield* ProjectFixture.make;
      yield* writeFile("package.json", "{}");
      const failure = yield* Effect.flip(Project.discover(packageRoot));
      expect(failure).toMatchObject({
        _tag: "PackageTypeError",
        manifestFilePath: absolutePath("package.json"),
      });
      yield* writeFile("nested/package.json", `{"type":"module"}`);
      yield* writeFile("nested/convex/manual.ts");
      yield* writeFile("nested/confect/tables/users.ts");
      const nested = yield* Project.discover(absolutePath("nested"));
      expect(nested.tables).toHaveLength(1);
      yield* writeFile("nested/confect/tasks.impl.cts");
      const commonJsSourceError = yield* Effect.flip(
        Project.discover(absolutePath("nested")),
      );
      expect(commonJsSourceError).toMatchObject({
        _tag: "CommonJsSourceError",
        absoluteFilePath: absolutePath("nested/confect/tasks.impl.cts"),
      });
    }),
  );
  it.effect(
    "finds the nearest package and preserves logical origins without running inputs",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, writeFile } =
          yield* ProjectFixture.make;
        yield* writeFile("convex.json", '{"functions":"./src/backend/"}');
        yield* writeFile("src/backend/convex.config.ts");
        yield* Effect.forEach(
          ["billing", "billing/items", "other/items", "__proto__"],
          (groupName) =>
            Effect.gen(function* () {
              yield* writeFile(`src/confect/${groupName}.impl.ts`);
              yield* writeFile(`src/confect/${groupName}.spec.ts`);
            }),
          { concurrency: 1 },
        );
        yield* Effect.forEach(
          [
            "tables/nested/users.ts",
            "tables/notes.ts",
            "tables/skip.d.ts",
            "_generated/ignored.spec.ts",
            "middleware/Guard.impl.ts",
            "arbitrary.ts",
            "billing/http.ts",
            "billing/dependencies.ts",
            "auth.ts",
            "http.ts",
            "crons.ts",
            "dependencies.ts",
            "dependencies.query.ts",
            "dependencies.mutation.ts",
            "dependencies.action.ts",
            "dependencies.nodeAction.ts",
          ],
          (relativeFilePath) => writeFile(`src/confect/${relativeFilePath}`),
          { concurrency: 1 },
        );
        const project = yield* Project.discover(
          absolutePath("src/confect/billing"),
        );
        const mismatchedGroup = {
          ...project.groups[0],
          groupImpl: project.groups[1].groupImpl,
        };
        const duplicatedTables = {
          ...project,
          tables: [...project.tables, ...project.tables],
        };
        expectTypeOf(mismatchedGroup).not.toExtend<
          Project.Project["groups"][number]
        >();
        expectTypeOf(duplicatedTables).not.toExtend<Project.Project>();
        expect(project.packageRoot).toBe(packageRoot);
        expect(project.functionsDirectory).toBe(absolutePath("src/backend"));
        expect(project.confectDirectory).toBe(absolutePath("src/confect"));
        expect(project.applicationDefinitionSource).toMatchObject({
          role: "config",
          logicalModulePath: "src/backend/convex.config.ts",
        });
        expect(Array.map(project.groups, (group) => group.groupName)).toEqual([
          "__proto__",
          "billing",
          "billing/items",
          "other/items",
        ]);
        expect(project.groups[2]).toEqual({
          groupName: "billing/items",
          groupSpec: {
            role: "spec",
            logicalModulePath: "src/confect/billing/items.spec.ts",
            absoluteFilePath: absolutePath("src/confect/billing/items.spec.ts"),
            exportName: "default",
          },
          groupImpl: {
            role: "impl",
            logicalModulePath: "src/confect/billing/items.impl.ts",
            absoluteFilePath: absolutePath("src/confect/billing/items.impl.ts"),
            exportName: "default",
          },
        });
        expect(Array.map(project.tables, (table) => table.tableName)).toEqual([
          "users",
          "notes",
        ]);
        expect(
          Array.map(
            project.optionalEntrySources,
            (optionalEntrySource) => optionalEntrySource.role,
          ),
        ).toEqual([
          "auth",
          "crons",
          "dependencies.action",
          "dependencies.mutation",
          "dependencies.nodeAction",
          "dependencies.query",
          "dependencies",
          "http",
        ]);
        expect(project.dependencyPaths).toContain(absolutePath("convex.json"));
        expect(project.dependencyPaths).toContain(
          absolutePath("src/backend/convex.config.ts"),
        );
      }),
  );

  it.effect(
    "reserves only the Confect source root's app.ts and rejects competing definitions",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, writeFile } =
          yield* ProjectFixture.make;
        yield* writeFile("convex.json", '{"functions":"src/backend"}');
        yield* writeFile("src/confect/nested/app.ts");
        yield* writeFile("src/confect/child/convex.config.ts");
        yield* writeFile("src/confect/app.spec.ts");
        yield* writeFile("src/confect/app.impl.ts");
        const withoutRoot = yield* Project.discover(packageRoot);
        expect(withoutRoot.applicationDefinitionSource).toBeUndefined();
        expect(withoutRoot.dependencyPaths).toContain(
          absolutePath("src/confect/app.ts"),
        );
        yield* writeFile("src/confect/app.ts");
        const project = yield* Project.discover(packageRoot);
        expect(project.applicationDefinitionSource).toEqual({
          role: "config",
          absoluteFilePath: absolutePath("src/confect/app.ts"),
          logicalModulePath: "src/confect/app.ts",
          exportName: "default",
        });
        expect(project.optionalEntrySources).toEqual([]);
        expect(Array.map(project.groups, ({ groupName }) => groupName)).toEqual(
          ["app"],
        );
        yield* writeFile(
          "src/backend/convex.config.ts",
          `import "../confect/app";`,
        );
        const conflict = yield* Effect.flip(Project.discover(packageRoot));
        expect(Project.ApplicationDefinitionConflictError.is(conflict)).toBe(
          true,
        );
        expect(conflict.dependencyPaths).toEqual([
          absolutePath("src/confect/app.ts"),
          absolutePath("src/backend/convex.config.ts"),
          absolutePath("src/confect/_generated/.confect-outputs.json"),
        ]);
      }),
  );

  it.effect(
    "allows absent config and tables, empty and table-only applications",
    () =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, writeFile } =
          yield* ProjectFixture.make;
        const emptyProject = yield* Project.discover(packageRoot);
        expect(emptyProject).toMatchObject({
          functionsDirectory: absolutePath("convex"),
          applicationDefinitionSource: undefined,
          groups: [],
          tables: [],
          optionalEntrySources: [],
        });
        yield* writeFile("confect/tables/only.ts");
        expect((yield* Project.discover(packageRoot)).tables).toMatchObject([
          {
            tableName: "only",
            tableSource: { logicalModulePath: "confect/tables/only.ts" },
          },
        ]);
      }),
  );

  it.effect.each(["{", "null", '{"functions":false}', '{"functions":""}'])(
    "rejects invalid convex.json: %s",
    (configurationText) =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, writeFile } =
          yield* ProjectFixture.make;
        yield* writeFile("convex.json", configurationText);
        const discoveryError = yield* Effect.flip(
          Project.discover(packageRoot),
        );
        expect(Project.InvalidConfigurationError.is(discoveryError)).toBe(true);
        expect(discoveryError).toMatchObject({
          _tag: "InvalidConfigurationError",
          convexConfigurationFilePath: absolutePath("convex.json"),
        });
        yield* writeFile("convex.json", "{}");
        expect((yield* Project.discover(packageRoot)).groups).toEqual([]);
      }),
  );

  it.effect("distinguishes a directory conflict from malformed config", () =>
    Effect.gen(function* () {
      const { packageRoot, absolutePath, writeFile } =
        yield* ProjectFixture.make;
      yield* writeFile("convex.json", '{"functions":"confect"}');
      const discoveryError = yield* Effect.flip(Project.discover(packageRoot));
      expect(Project.DirectoryConflictError.is(discoveryError)).toBe(true);
      expect(discoveryError).toMatchObject({
        convexConfigurationFilePath: absolutePath("convex.json"),
        functionsDirectory: absolutePath("confect"),
      });
      yield* writeFile("convex.json", "{}");
      expect((yield* Project.discover(packageRoot)).groups).toEqual([]);
    }),
  );

  it.effect("rejects a functions root symlinked to the source directory", () =>
    Effect.gen(function* () {
      const { packageRoot, absolutePath, fileSystem, writeFile } =
        yield* ProjectFixture.make;
      yield* writeFile("confect/jobs.spec.ts");
      yield* writeFile("confect/jobs.impl.ts");
      yield* fileSystem.remove(absolutePath("convex"), { recursive: true });
      yield* fileSystem.symlink(
        absolutePath("confect"),
        absolutePath("convex"),
      );
      const discoveryError = yield* Effect.flip(Project.discover(packageRoot));
      expect(Project.DirectoryConflictError.is(discoveryError)).toBe(true);
      expect(discoveryError).toMatchObject({
        convexConfigurationFilePath: absolutePath("convex.json"),
        functionsDirectory: absolutePath("convex"),
      });
    }),
  );

  it.effect.each(["spec", "impl"] as const)(
    "retains both watch paths for a missing sibling of a %s",
    (role) =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, writeFile } =
          yield* ProjectFixture.make;
        const siblingFilePath = Match.value(role).pipe(
          Match.when("spec", () => "confect/a/item.impl.ts"),
          Match.when("impl", () => "confect/a/item.spec.ts"),
          Match.exhaustive,
        );
        const presentFilePath = `confect/a/item.${role}.ts`;
        yield* writeFile(presentFilePath);
        const discoveryError = yield* Effect.flip(
          Project.discover(packageRoot),
        );
        expect(Project.MissingSiblingError.is(discoveryError)).toBe(true);
        expect(discoveryError).toMatchObject({
          presentGroupSource: {
            role,
            absoluteFilePath: absolutePath(presentFilePath),
          },
          missingSiblingFilePath: absolutePath(siblingFilePath),
        });
        expect(discoveryError.dependencyPaths).toContain(
          absolutePath(siblingFilePath),
        );
        expect(discoveryError.dependencyPaths).toContain(
          absolutePath(presentFilePath),
        );
        yield* writeFile(siblingFilePath);
        expect((yield* Project.discover(packageRoot)).groups).toMatchObject([
          { groupName: "a/item" },
        ]);
      }),
  );

  it.effect.each([
    [
      "bad-name/child.spec.ts",
      { _tag: "InvalidGroupSegmentError", groupSegment: "bad-name" },
    ],
    [
      "schema.spec.ts",
      { _tag: "InvalidGroupSegmentError", groupSegment: "schema" },
    ],
    [
      "tables/_users.ts",
      { _tag: "InvalidTableNameError", tableName: "_users" },
    ],
    [
      "tables/nested/default.ts",
      { _tag: "InvalidTableNameError", tableName: "default" },
    ],
    [
      `tables/${String.repeat("x", 65)}.ts`,
      { _tag: "InvalidTableNameError", tableName: String.repeat("x", 65) },
    ],
  ] as const)(
    "reports an invalid input at %s",
    ([relativeFilePath, expectedDiscoveryError]) =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, writeFile } =
          yield* ProjectFixture.make;
        yield* writeFile(`confect/${relativeFilePath}`);
        const discoveryError = yield* Effect.flip(
          Project.discover(packageRoot),
        );
        expect(
          Match.valueTags(expectedDiscoveryError, {
            InvalidGroupSegmentError: () =>
              Project.InvalidGroupSegmentError.is(discoveryError),
            InvalidTableNameError: () =>
              Project.InvalidTableNameError.is(discoveryError),
          }),
        ).toBe(true);
        expect(discoveryError).toMatchObject({
          ...expectedDiscoveryError,
          absoluteFilePath: absolutePath(`confect/${relativeFilePath}`),
        });
      }),
  );

  it.effect("reports both paths for a globally duplicated table name", () =>
    Effect.gen(function* () {
      const { packageRoot, absolutePath, writeFile } =
        yield* ProjectFixture.make;
      yield* writeFile("confect/tables/a/users.ts");
      yield* writeFile("confect/tables/b/users.ts");
      const discoveryError = yield* Effect.flip(Project.discover(packageRoot));
      expect(Project.DuplicateTableError.is(discoveryError)).toBe(true);
      expect(discoveryError).toMatchObject({
        tableName: "users",
        firstTableSource: {
          absoluteFilePath: absolutePath("confect/tables/a/users.ts"),
        },
        secondTableSource: {
          absoluteFilePath: absolutePath("confect/tables/b/users.ts"),
        },
      });
      expect(discoveryError.message).toContain("confect/tables/a/users.ts");
    }),
  );

  it.effect("discovers an app with no Convex functions directory", () =>
    Effect.gen(function* () {
      const { packageRoot, absolutePath, fileSystem, writeFile } =
        yield* ProjectFixture.make;
      const functionsDirectory = absolutePath("convex");
      yield* fileSystem.remove(functionsDirectory);
      yield* writeFile("confect/jobs.spec.ts");
      yield* writeFile("confect/jobs.impl.ts");
      const project = yield* Project.discover(packageRoot);
      expect(project).toMatchObject({
        functionsDirectory,
        physicalFunctionsDirectory: functionsDirectory,
        applicationDefinitionSource: undefined,
        groups: [{ groupName: "jobs" }],
      });
      const directoryCreated = yield* fileSystem.exists(functionsDirectory);
      expect(directoryCreated).toBe(false);
    }),
  );

  it.effect.each(["convex", "confect"])(
    "identifies the missing %s directory",
    (directoryName) =>
      Effect.gen(function* () {
        const { packageRoot, absolutePath, fileSystem } =
          yield* ProjectFixture.make;
        yield* fileSystem.remove(absolutePath(directoryName), {
          recursive: true,
        });
        const discoveryError = yield* Effect.flip(
          Project.discover(packageRoot, {
            requireConvexFunctionsDirectory: true,
          }),
        );
        expect(Project.ReadError.is(discoveryError)).toBe(true);
        expect(discoveryError).toMatchObject({
          _tag: "ReadError",
          fileSystemPath: absolutePath(directoryName),
        });
        expect(discoveryError.dependencyPaths).toContain(
          absolutePath("convex.json"),
        );
      }),
  );
});
