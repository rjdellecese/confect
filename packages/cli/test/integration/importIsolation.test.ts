import { assert, expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { pipe } from "effect/Function";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Str from "effect/String";
import * as esbuild from "esbuild";
import { pathToFileURL } from "node:url";
import * as Project from "./Project";

const buildEntry = Effect.fnUntraced(function* (root: string, entry: string) {
  const path = yield* Path.Path;
  const outfile = `${path.basename(entry)}.mjs`;
  const built = yield* Effect.promise(() =>
    esbuild.build({
      absWorkingDir: root,
      stdin: {
        contents: `export ${entry === "convex/schema.ts" ? "{ default }" : "*"} from "./${entry}"; export { reads } from "./reads";`,
        resolveDir: root,
      },
      outfile,
      bundle: true,
      platform: "browser",
      format: "esm",
      metafile: true,
    }),
  );
  const output = built.metafile.outputs[outfile];
  assert(output);
  const inputs = pipe(
    Record.toEntries(output.inputs),
    Array.filter(([, input]) => input.bytesInOutput > 0),
    Array.map(([name]) => name),
  ).sort();
  const runtime = yield* Effect.promise(
    () => import(pathToFileURL(path.join(root, outfile)).href),
  );
  return { inputs, runtime };
});

layer(Project.layer, { excludeTestServices: true })(
  "generated Convex bundles",
  (it) => {
    it.effect.each(["app", "component"] as const)(
      "ships only the %s handlers' table dependencies without forcing their schemas",
      (target) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const project = yield* Project.make;
          if (target === "component") {
            yield* project.write(
              "package.json",
              '{"type":"module","name":"fixture"}',
            );
            yield* project.write(
              "convex/convex.config.ts",
              'import { defineComponent } from "convex/server"; export default defineComponent("fixture");',
            );
          }
          yield* project.write(
            "reads.ts",
            "export const reads: string[] = [];",
          );
          for (const name of ["notes", "users", "unused"]) {
            yield* project.write(
              `confect/tables/${name}.ts`,
              `import { Table } from "@confect/core";
import * as Schema from "effect/Schema";
import { reads } from "../../reads";
export default Table.make(() => {
  reads.push("${name}");
  return Schema.Struct({ text: Schema.String });
});`,
            );
          }
          yield* project.write(
            "confect/notes.spec.ts",
            `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
export default GroupSpec.make().addFunction(FunctionSpec.publicQuery({
  name: "list", returns: () => Schema.Array(Schema.Struct({ text: Schema.String })),
}));`,
          );
          yield* project.write(
            "confect/ping.ts",
            `import { queryGeneric } from "convex/server";
export const ping = queryGeneric(() => "pong");`,
          );
          yield* project.write(
            "confect/plain.spec.ts",
            `import { FunctionSpec, GroupSpec } from "@confect/core";
import type { ping } from "./ping";
export default GroupSpec.make().addFunction(
  FunctionSpec.convexPublicQuery<typeof ping>()("ping"),
);`,
          );
          yield* project.write(
            "confect/plain.impl.ts",
            `import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import { ping } from "./ping";
import plainSpec from "./plain.spec";
export default GroupImpl.make(plainSpec).pipe(
  Layer.provide(FunctionImpl.make(plainSpec, "ping", ping)),
  GroupImpl.finalize,
);`,
          );
          yield* project.write(
            "confect/mixed.spec.ts",
            `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
import type { ping } from "./ping";
export default GroupSpec.make()
  .addFunction(FunctionSpec.convexPublicQuery<typeof ping>()("ping"))
  .addFunction(FunctionSpec.publicQuery({ name: "echo", returns: () => Schema.String }));`,
          );
          yield* project.write(
            "confect/mixed.impl.ts",
            `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import { ping } from "./ping";
import mixedSpec from "./mixed.spec";
export default GroupImpl.make(mixedSpec).pipe(
  Layer.provide(FunctionImpl.make(mixedSpec, "ping", ping)),
  Layer.provide(FunctionImpl.make(mixedSpec, "echo", () => Effect.succeed("echo"))),
  GroupImpl.finalize,
);`,
          );
          yield* fs.makeDirectory(
            path.join(project.root, "confect/middleware"),
          );
          yield* project.write(
            "confect/middleware/audit.spec.ts",
            `import { MiddlewareSpec } from "@confect/core";
export default class Audit extends MiddlewareSpec.MiddlewareSpec<Audit>()("Audit", {
  functionTypes: { query: true, mutation: false, action: false },
}) {}`,
          );
          yield* project.write(
            "confect/middleware/audit.impl.ts",
            `import * as Effect from "effect/Effect";
import { MiddlewareImpl } from "../_generated/server";
import { DatabaseReader } from "../_generated/services";
import usersTable from "../_generated/tables/users";
import Audit from "./audit.spec";
export default MiddlewareImpl.make(Audit, (next) => Effect.gen(function* () {
  const reader = yield* DatabaseReader;
  yield* reader.table(usersTable).index("by_creation_time").first().pipe(Effect.orDie);
  return yield* next;
}));`,
          );
          yield* project.write(
            "confect/audited.spec.ts",
            `import notesSpec from "./notes.spec";
import Audit from "./middleware/audit.spec";
export default notesSpec.middleware(Audit);`,
          );
          yield* project.write(
            "confect/audited.impl.ts",
            `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import { DatabaseReader } from "./_generated/services";
import notesTable from "./_generated/tables/notes";
import Audit from "./middleware/audit.impl";
import auditedSpec from "./audited.spec";
export default GroupImpl.make(auditedSpec).pipe(
  Layer.provide(FunctionImpl.make(auditedSpec, "list", () => Effect.gen(function* () {
    const reader = yield* DatabaseReader;
    return yield* reader.table(notesTable).index("by_creation_time").collect().pipe(Effect.orDie);
  }))),
  Layer.provide(Audit),
  GroupImpl.finalize,
);`,
          );
          const generation = yield* project.start(
            "codegen",
            target === "component" ? ["--component-dir", "convex"] : [],
          );
          const exitCode = yield* generation.handle.exitCode;
          const log = generation.output();
          assert.strictEqual(Number(exitCode), 0, log);

          for (const [entry, names, functions] of [
            ["plain", [], ["ping"]],
            ["mixed", [], ["echo", "ping"]],
            ["notes", ["notes"], ["list"]],
            ["audited", ["notes", "users"], ["list"]],
          ] as const) {
            const { inputs, runtime } = yield* buildEntry(
              project.root,
              `convex/${entry}.ts`,
            );
            assert.include(
              inputs,
              `confect/_generated/registeredFunctions/${entry}.ts`,
              entry,
            );
            assert.include(inputs, `confect/${entry}.impl.ts`, entry);
            assert.deepEqual(
              Array.filter(inputs, Str.startsWith("confect/tables/")),
              Array.map(names, (name) => `confect/tables/${name}.ts`),
              entry,
            );
            assert.notInclude(inputs, "confect/_generated/schema.ts", entry);
            assert.notInclude(
              inputs,
              "confect/_generated/convexSchema.ts",
              entry,
            );
            assert.deepEqual(runtime.reads, [], entry);
            for (const name of functions) {
              expect(runtime[name].isQuery).toBe(true);
            }
          }
          const deploy = yield* buildEntry(project.root, "convex/schema.ts");
          expect(Record.keys(deploy.runtime.default.tables).sort()).toEqual([
            "notes",
            "unused",
            "users",
          ]);
          assert(Array.isArray(deploy.runtime.reads));
          assert(Array.every(deploy.runtime.reads, Predicate.isString));
          expect(Array.sort(deploy.runtime.reads, Str.Order)).toEqual([
            "notes",
            "unused",
            "users",
          ]);
        }).pipe(Effect.scoped),
      { timeout: 60_000 },
    );
  },
);
