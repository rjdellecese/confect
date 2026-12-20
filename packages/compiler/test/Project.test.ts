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
        for (const name of [
          "billing",
          "billing/items",
          "other/items",
          "__proto__",
        ]) {
          yield* write(`src/confect/${name}.impl.ts`);
          yield* write(`src/confect/${name}.spec.ts`);
        }
        for (const entry of [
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
        ]) {
          yield* write(`src/confect/${entry}`);
        }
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

  it.effect.each([
    "{",
    "null",
    '{"functions":false}',
    '{"functions":""}',
    '{"functions":"confect"}',
  ])("rejects invalid convex.json: %s", (text) =>
    Effect.gen(function* () {
      const { root, local, write } = yield* fixture;
      yield* write("convex.json", text);
      const error = yield* Effect.flip(Project.discover(root));
      expect(Project.ProjectError.is(error)).toBe(true);
      expect(error).toMatchObject({
        code: "InvalidConfig",
        path: local("convex.json"),
      });
      yield* write("convex.json", "{}");
      expect((yield* Project.discover(root)).groups).toEqual([]);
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
        expect(error).toMatchObject({
          code: "MissingPair",
          path: local(present),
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
    "bad-name/child.spec.ts",
    "schema.spec.ts",
    "tables/_users.ts",
    "tables/nested/default.ts",
  ])("reports an invalid input at %s", (name) =>
    Effect.gen(function* () {
      const { root, local, write } = yield* fixture;
      yield* write(`confect/${name}`);
      const failure = yield* Effect.flip(Project.discover(root));
      expect(failure).toMatchObject({
        code: "InvalidName",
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
      expect(error).toMatchObject({
        code: "DuplicateTable",
        path: local("confect/tables/b/users.ts"),
      });
      expect(error.detail).toContain("confect/tables/a/users.ts");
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
          code: "FileSystem",
          path: local(name),
        });
        expect(failure.dependencies).toContain(local("convex.json"));
      }),
  );
});
