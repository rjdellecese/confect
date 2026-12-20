import { Project } from "@confect/compiler";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { fixture } from "./fixture";

layer(NodeServices.layer)("Project.discover", (it) => {
  it.effect(
    "finds the nearest package and preserves logical origins without running inputs",
    () =>
      Effect.gen(function* () {
        const { root, local, write } = yield* fixture;
        yield* write("convex.json", '{"functions":"./src/backend/"}');
        yield* write("src/backend/convex.config.ts");
        yield* Effect.forEach(
          ["billing", "billing/items", "other/items", "__proto__"],
          (name) =>
            Effect.gen(function* () {
              yield* write(`src/confect/${name}.impl.ts`);
              yield* write(`src/confect/${name}.spec.ts`);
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
          (entry) => write(`src/confect/${entry}`),
          { concurrency: 1 },
        );
        const project = yield* Project.discover(local("src/confect/billing"));
        expect(project.root).toBe(root);
        expect(project.functions).toBe(local("src/backend"));
        expect(project.confect).toBe(local("src/confect"));
        expect(project.config).toMatchObject({
          role: "config",
          path: "src/backend/convex.config.ts",
        });
        expect(Array.map(project.groups, (group) => group.name)).toEqual([
          "__proto__",
          "billing",
          "billing/items",
          "other/items",
        ]);
        expect(project.groups[2]).toEqual({
          name: "billing/items",
          spec: {
            role: "spec",
            path: "src/confect/billing/items.spec.ts",
            file: local("src/confect/billing/items.spec.ts"),
            exportName: "default",
          },
          impl: {
            role: "impl",
            path: "src/confect/billing/items.impl.ts",
            file: local("src/confect/billing/items.impl.ts"),
            exportName: "default",
          },
        });
        expect(Array.map(project.tables, (table) => table.name)).toEqual([
          "users",
          "notes",
        ]);
        expect(Array.map(project.special, (source) => source.role)).toEqual([
          "auth",
          "crons",
          "dependencies.action",
          "dependencies.mutation",
          "dependencies.nodeAction",
          "dependencies.query",
          "dependencies",
          "http",
        ]);
        expect(project.dependencies).toContain(local("convex.json"));
        expect(project.dependencies).toContain(
          local("src/backend/convex.config.ts"),
        );
      }),
  );

  it.effect(
    "allows absent config and tables, empty and table-only applications",
    () =>
      Effect.gen(function* () {
        const { root, local, write } = yield* fixture;
        const empty = yield* Project.discover(root);
        expect(empty).toMatchObject({
          functions: local("convex"),
          config: undefined,
          groups: [],
          tables: [],
          special: [],
        });
        yield* write("confect/tables/only.ts");
        expect((yield* Project.discover(root)).tables).toMatchObject([
          { name: "only", source: { path: "confect/tables/only.ts" } },
        ]);
      }),
  );

  it.effect.each(["{", "null", '{"functions":false}', '{"functions":""}'])(
    "rejects invalid convex.json: %s",
    (text) =>
      Effect.gen(function* () {
        const { root, local, write } = yield* fixture;
        yield* write("convex.json", text);
        const error = yield* Effect.flip(Project.discover(root));
        expect(Project.InvalidConfigError.is(error)).toBe(true);
        expect(error).toMatchObject({
          _tag: "InvalidConfigError",
          path: local("convex.json"),
        });
        yield* write("convex.json", "{}");
        expect((yield* Project.discover(root)).groups).toEqual([]);
      }),
  );

  it.effect("distinguishes a directory conflict from malformed config", () =>
    Effect.gen(function* () {
      const { root, local, write } = yield* fixture;
      yield* write("convex.json", '{"functions":"confect"}');
      const error = yield* Effect.flip(Project.discover(root));
      expect(Project.DirectoryConflictError.is(error)).toBe(true);
      expect(error).toMatchObject({
        path: local("convex.json"),
        directory: local("confect"),
      });
      yield* write("convex.json", "{}");
      expect((yield* Project.discover(root)).groups).toEqual([]);
    }),
  );

  it.effect("rejects a functions root symlinked to the source directory", () =>
    Effect.gen(function* () {
      const { root, local, fs, write } = yield* fixture;
      yield* write("confect/jobs.spec.ts");
      yield* write("confect/jobs.impl.ts");
      yield* fs.remove(local("convex"), { recursive: true });
      yield* fs.symlink(local("confect"), local("convex"));
      const error = yield* Effect.flip(Project.discover(root));
      expect(Project.DirectoryConflictError.is(error)).toBe(true);
      expect(error).toMatchObject({
        path: local("convex.json"),
        directory: local("convex"),
      });
    }),
  );

  it.effect.each(["spec", "impl"])(
    "retains both watch paths for a missing sibling of a %s",
    (role) =>
      Effect.gen(function* () {
        const { root, local, write } = yield* fixture;
        const sibling = `confect/a/item.${role === "spec" ? "impl" : "spec"}.ts`;
        const present = `confect/a/item.${role}.ts`;
        yield* write(present);
        const error = yield* Effect.flip(Project.discover(root));
        expect(Project.MissingSiblingError.is(error)).toBe(true);
        expect(error).toMatchObject({
          present: { role, file: local(present) },
          missing: local(sibling),
        });
        expect(error.dependencies).toContain(local(sibling));
        expect(error.dependencies).toContain(local(present));
        yield* write(sibling);
        expect((yield* Project.discover(root)).groups).toMatchObject([
          { name: "a/item" },
        ]);
      }),
  );

  it.effect.each([
    [
      "bad-name/child.spec.ts",
      { _tag: "InvalidGroupSegmentError", segment: "bad-name" },
    ],
    ["schema.spec.ts", { _tag: "InvalidGroupSegmentError", segment: "schema" }],
    [
      "tables/_users.ts",
      { _tag: "InvalidTableNameError", tableName: "_users" },
    ],
    [
      "tables/nested/default.ts",
      { _tag: "InvalidTableNameError", tableName: "default" },
    ],
  ] as const)("reports an invalid input at %s", ([name, expected]) =>
    Effect.gen(function* () {
      const { root, local, write } = yield* fixture;
      yield* write(`confect/${name}`);
      const failure = yield* Effect.flip(Project.discover(root));
      expect(failure).toMatchObject({
        ...expected,
        path: local(`confect/${name}`),
      });
    }),
  );

  it.effect("reports both paths for a globally duplicated table name", () =>
    Effect.gen(function* () {
      const { root, local, write } = yield* fixture;
      yield* write("confect/tables/a/users.ts");
      yield* write("confect/tables/b/users.ts");
      const error = yield* Effect.flip(Project.discover(root));
      expect(Project.DuplicateTableError.is(error)).toBe(true);
      expect(error).toMatchObject({
        tableName: "users",
        first: { file: local("confect/tables/a/users.ts") },
        second: { file: local("confect/tables/b/users.ts") },
      });
      expect(error.message).toContain("confect/tables/a/users.ts");
    }),
  );

  it.effect.each(["convex", "confect"])(
    "identifies the missing %s directory",
    (name) =>
      Effect.gen(function* () {
        const { root, local, fs } = yield* fixture;
        yield* fs.remove(local(name), { recursive: true });
        const failure = yield* Effect.flip(Project.discover(root));
        expect(failure).toMatchObject({
          _tag: "ReadError",
          path: local(name),
        });
        expect(failure.dependencies).toContain(local("convex.json"));
      }),
  );
});
