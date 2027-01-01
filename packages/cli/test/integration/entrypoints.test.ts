import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as ChildProcess from "effect/process/ChildProcess";
import * as Vite from "vite";
import * as BinaryConsumer from "./BinaryConsumer";

const groups = [
  {
    name: "lookup",
    provider: "query",
    declaration: "publicQuery",
    platform: "browser",
  },
  {
    name: "save",
    provider: "mutation",
    declaration: "publicMutation",
    platform: "browser",
  },
  {
    name: "notify",
    provider: "action",
    declaration: "publicAction",
    platform: "browser",
  },
  {
    name: "archive",
    provider: "nodeAction",
    declaration: "internalNodeAction",
    platform: "node",
  },
] as const;

const generateApplication = Effect.gen(function* () {
  const consumer = yield* BinaryConsumer.make;
  const { write, run } = consumer;
  yield* write(
    "confect/probe.ts",
    `import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
export const observe = (event: string) => Effect.runSync(Console.log(event));`,
  );
  yield* write(
    "confect/dependencies.ts",
    `import * as Layer from "effect/Layer"; export default Layer.empty;`,
  );
  for (const { name, provider, declaration, platform } of groups) {
    const { builder, providerProbe } = Match.value(platform).pipe(
      Match.when("node", () => ({
        builder: "makeNode",
        providerProbe: `import * as NodePath from "node:path"; observe(NodePath.basename("/nodeAction"));`,
      })),
      Match.when("browser", () => ({
        builder: "make",
        providerProbe: `observe("${provider}");`,
      })),
      Match.exhaustive,
    );
    yield* write(
      `confect/dependencies.${provider}.ts`,
      `import * as Layer from "effect/Layer";
import { observe } from "./probe";
${providerProbe}
export default Layer.empty;`,
    );
    yield* write(
      `confect/${name}.spec.ts`,
      `import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";
import { observe } from "./probe";
export default GroupSpec.${builder}().addFunction(FunctionSpec.${declaration}({
  name: "run",
  args: () => { observe("${name}:args"); return {}; },
  returns: () => { observe("${name}:returns"); return Schema.Null; },
  error: () => { observe("${name}:error"); return Schema.String; },
}));`,
    );
    yield* write(
      `confect/${name}.impl.ts`,
      `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import spec from "./${name}.spec";
${name === "lookup" ? `import entries from "./_generated/tables/entries"; import { observe } from "./probe"; observe(entries.tableName);` : ""}
export default GroupImpl.make(spec).pipe(
  Layer.provide(FunctionImpl.make(spec, "run", () => Effect.succeed(null))),
  GroupImpl.finalize,
);`,
    );
  }
  for (const tableName of ["entries", "drafts"]) {
    yield* write(
      `confect/tables/${tableName}.ts`,
      `import { Table } from "@confect/core";
import * as Schema from "effect/Schema";
import { observe } from "../probe";
export default Table.make(() => {
  observe("${tableName}:fields");
  return Schema.Struct({ title: Schema.String });
});`,
    );
  }
  yield* write(
    "client.ts",
    `import { Ref } from "@confect/core";
import refs from "./confect/_generated/refs";
import { observe } from "./confect/probe";
observe(Ref.getConvexFunctionName(refs.public.lookup.run));
observe(String(Ref.hasErrorSchema(refs.public.lookup.run)));`,
  );
  const { status, output } = yield* run(["build", "--target", "convex"]);
  assert.strictEqual(status, 0, output);
  return consumer;
});

layer(NodeServices.layer, { excludeTestServices: true })(
  "generated bundles",
  (it) => {
    it.effect(
      "keeps registration and deployment code out of the browser and isolates each group's live imports",
      () =>
        Effect.gen(function* () {
          const { packageRoot, absolutePath, write } =
            yield* generateApplication;
          const path = yield* Path.Path;
          const bundle = Effect.fn("Entrypoints.bundle")(function* (
            entryPoint: string,
            platform: (typeof groups)[number]["platform"],
          ) {
            const result = yield* Effect.promise(() =>
              Vite.build({
                root: packageRoot,
                configFile: false,
                envFile: false,
                publicDir: false,
                logLevel: "silent",
                ssr: { noExternal: true },
                build: {
                  ssr: platform === "node",
                  write: false,
                  minify: false,
                  rolldownOptions: {
                    input: absolutePath(entryPoint),
                    preserveEntrySignatures: "strict",
                    output: { format: "es", codeSplitting: false },
                  },
                },
              }),
            );
            assert("output" in result);
            const [chunk] = result.output;
            yield* write("entry.mjs", chunk.code);
            const child = yield* ChildProcess.make(
              process.execPath,
              ["entry.mjs"],
              {
                cwd: packageRoot,
                extendEnv: false,
              },
            );
            const output = yield* child.all.pipe(
              Stream.decodeText(),
              Stream.mkString,
            );
            const exitCode = yield* child.exitCode;
            assert.strictEqual(exitCode, 0, output);
            const inputs = Array.map(chunk.moduleIds, (id) =>
              Vite.normalizePath(path.relative(packageRoot, id)),
            );
            const importsServer = Array.some(inputs, (id) =>
              /\/(?:packages|@confect)\/server\//u.test(id),
            );
            return { inputs, output, importsServer };
          });

          const client = yield* bundle("client.ts", "browser");
          expect(String.trim(client.output)).toBe("lookup:run\ntrue");
          expect(client.importsServer).toBe(false);
          expect(client.inputs).toContain("confect/_generated/refs.ts");
          for (const { name } of groups) {
            expect(client.inputs).toContain(`confect/${name}.spec.ts`);
            expect(client.inputs).not.toContain(`confect/${name}.impl.ts`);
          }

          for (const { name, provider, platform } of groups) {
            const { inputs, output, importsServer } = yield* bundle(
              `convex/${name}.ts`,
              platform,
            );
            expect(inputs).toContain(
              `confect/_generated/registeredFunctions/${name}.ts`,
            );
            expect(inputs).toContain("confect/dependencies.ts");
            expect(inputs).toContain(`confect/dependencies.${provider}.ts`);
            expect(inputs).toContain(`confect/${name}.impl.ts`);
            expect(importsServer).toBe(true);
            expect(output).toContain(provider);
            expect(output).not.toContain(":fields");
            for (const other of groups) {
              if (other.name !== name) {
                expect(inputs).not.toContain(`confect/${other.name}.impl.ts`);
                expect(output).not.toContain(`${other.name}:`);
                expect(inputs).not.toContain(
                  `confect/dependencies.${other.provider}.ts`,
                );
              }
            }
            expect(inputs).not.toContain("confect/_generated/schema.ts");
            expect(inputs).not.toContain("confect/_generated/convexSchema.ts");
            expect(inputs).not.toContain("confect/tables/drafts.ts");
            expect(inputs.includes("confect/tables/entries.ts")).toBe(
              name === "lookup",
            );
            expect(inputs.includes("confect/_generated/tableNames.ts")).toBe(
              provider === "query" || provider === "mutation",
            );
          }

          const tableRegistry = yield* bundle(
            "confect/_generated/schema.ts",
            "browser",
          );
          expect(tableRegistry.inputs).toContain("confect/tables/entries.ts");
          expect(tableRegistry.output).toBe("");
          const schema = yield* bundle("convex/schema.ts", "browser");
          expect(schema.inputs).toContain("confect/_generated/convexSchema.ts");
          const fields = String.split(String.trim(schema.output), "\n");
          expect(fields).toHaveLength(2);
          expect(fields).toEqual(
            expect.arrayContaining(["entries:fields", "drafts:fields"]),
          );
        }),
      60_000,
    );
  },
);
