import { once } from "node:events";
import * as NodeNet from "node:net";
import { fileURLToPath } from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import { vi } from "vitest";

const ready = "Generated files are up-to-date";
const group = "notes_and_random/random";
const cli = fileURLToPath(new URL("../../bin/confect.mjs", import.meta.url));
const example = fileURLToPath(
  new URL("../../../../apps/example", import.meta.url),
);
const compiler = fileURLToPath(
  new URL(
    "dist/effect-tsgo.cjs",
    import.meta.resolve("@effect/tsgo/package.json"),
  ),
);

const consumer = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner;
  const root = yield* fs.makeTempDirectoryScoped({
    prefix: "confect-consumer-",
  });
  const local = (file: string) => path.join(root, file);
  const copy = (file: string) => fs.copy(path.join(example, file), local(file));
  const read = (file: string) => fs.readFileString(local(file));
  const write = (file: string, text: string) =>
    fs.writeFileString(local(file), text);

  yield* fs.symlink(path.join(example, "node_modules"), local("node_modules"));
  yield* write("package.json", '{"type":"module"}');
  yield* write(
    "tsconfig.json",
    `{
    "compilerOptions": {
      "module": "ESNext", "target": "ESNext", "moduleResolution": "Bundler",
      "strict": true, "skipLibCheck": true, "exactOptionalPropertyTypes": true, "noEmit": true
    }
  }`,
  );
  yield* fs.makeDirectory(local("confect"));
  yield* fs.makeDirectory(local("convex"));

  const connection = vi.fn<(socket: NodeNet.Socket) => void>((socket) =>
    socket.destroy(),
  );
  const target = yield* Effect.acquireDisposable(
    Effect.sync(() => NodeNet.createServer(connection)),
  );
  yield* Effect.promise(() => once(target.listen(0, "127.0.0.1"), "listening"));
  const address = target.address();
  assert(address !== null && typeof address !== "string");

  const start = (...args: ReadonlyArray<string>) =>
    spawner.spawn(
      ChildProcess.make(process.execPath, [cli, ...args], {
        cwd: local("confect"),
        env: {
          HOME: root,
          USERPROFILE: root,
          CONFECT_DEV_URL: `http://127.0.0.1:${address.port}`,
          CONFECT_DEV_KEY: "unused-development-key",
          CONVEX_SELF_HOSTED_URL: `http://127.0.0.1:${address.port}`,
          CONVEX_SELF_HOSTED_ADMIN_KEY: "unused-test-key",
        },
        extendEnv: false,
      }),
    );
  const run = Effect.fn("Consumer.run")(function* (
    ...args: ReadonlyArray<string>
  ) {
    const child = yield* start(...args);
    const output = yield* child.all.pipe(Stream.decodeText(), Stream.mkString);
    const status = yield* child.exitCode;
    expect(connection).not.toHaveBeenCalled();
    return { status, output };
  });
  return {
    fs,
    local,
    copy,
    read,
    write,
    start,
    generateConvex: run("build", "--target", "convex"),
    run,
    connection,
  };
});

const exampleConsumer = Effect.gen(function* () {
  const project = yield* consumer;
  const path = yield* Path.Path;
  yield* project.copy("convex.json");
  for (const entry of yield* project.fs.readDirectory(
    path.join(example, "confect"),
    { recursive: true },
  )) {
    if (
      String.endsWith(entry, ".ts") &&
      !String.startsWith(entry, "_generated")
    ) {
      yield* project.fs.makeDirectory(
        project.local(`confect/${path.dirname(entry)}`),
        { recursive: true },
      );
      yield* project.copy(`confect/${entry}`);
    }
  }
  return project;
});

const singleGroup = Effect.gen(function* () {
  const project = yield* consumer;
  yield* project.fs.makeDirectory(project.local("confect/notes_and_random"));
  yield* project.copy(`confect/${group}.spec.ts`);
  return project;
});

const typeAssertions = `import type { Ref } from "@confect/core";
import type { FunctionReturnType } from "convex/server";
import type { Equals } from "effect/Types";
import type { NoteNotFound } from "./confect/notes_and_random/notes.spec";
import type { Id, TableNames } from "./confect/_generated/id";
import type { Docs, NotesDoc } from "./confect/_generated/docs";
import type { Components } from "./confect/_generated/components";
import refs from "./confect/_generated/refs";

type Check<T extends true> = T;
type Public = typeof refs.public.notes_and_random.notes;
type Internal = typeof refs.internal.notes_and_random.notes;
type Enqueue = typeof refs.public.workpool.enqueue;
type NativeEnqueue = typeof import("./convex/_generated/api").api.workpool.enqueue;
export type Contracts = [
  Check<Equals<TableNames, "notes" | "tags" | "users">>,
  Check<Equals<Docs["notes"], NotesDoc>>,
  Check<Equals<NotesDoc["_id"], Id<"notes">>>,
  Check<Equals<Ref.Args<Public["getOrFail"]>["noteId"], Id<"notes">>>,
  Check<Equals<Ref.Returns<Public["getOrFail"]>["_id"], Id<"notes">>>,
  Check<Equals<Ref.Returns<Public["getOrFail"]>["text"], string>>,
  Check<Equals<Ref.Error<Public["getOrFail"]>, NoteNotFound>>,
  Check<Equals<Extract<"clearAll", keyof Public>, never>>,
  Check<Equals<Extract<"insert", keyof Internal>, never>>,
  Check<Equals<Ref.Returns<Internal["clearAll"]>, null>>,
  Check<Equals<keyof Components, "workpool">>,
  Check<Equals<Components["workpool"], import("@convex-dev/workpool/_generated/component.js").ComponentApi<"workpool">>>,
  Check<Equals<Enqueue["_tag"], "Convex">>,
  Check<Equals<Ref.Returns<Enqueue>, FunctionReturnType<NativeEnqueue>>>
];
`;

layer(NodeServices.layer, { excludeTestServices: true })(
  "confect binary",
  (it) => {
    it.effect(
      "documents the local hosts without adding a runtime banner to help, version or completions",
      () =>
        Effect.gen(function* () {
          const { run } = yield* consumer;
          const help = yield* run("--help");
          assert.strictEqual(help.status, 0, help.output);
          expect(help.output).toContain("pnpm exec confect dev");
          expect(help.output).toContain("bunx --bun --no-install confect dev");
          expect(help.output).toContain("build --target convex --watch");
          const version = yield* run("--version");
          assert.strictEqual(version.status, 0, version.output);
          expect(version.output).toMatch(/^confect v\d+\.\d+\.\d+/u);
          const completions = yield* run("--completions", "bash");
          assert.strictEqual(completions.status, 0, completions.output);
          expect(completions.output).toContain("confect");
          for (const result of [help, version, completions]) {
            expect(result.output).not.toContain("Confect build runtime:");
          }
        }).pipe(Effect.scoped),
      30_000,
    );

    it.effect(
      "rejects missing target values, unsupported targets and the obsolete direct flag before starting",
      () =>
        Effect.gen(function* () {
          const { run } = yield* consumer;
          for (const args of [
            ["build", "--target"],
            ["build", "--target", "direct"],
            ["dev", "--target"],
            ["dev", "--target", "bundle"],
            ["dev", "--direct"],
          ]) {
            const { output, status } = yield* run(...args);
            assert.strictEqual(status, 1, output);
            expect(output).not.toContain("Confect build runtime:");
            expect(output).not.toContain(ready);
          }
        }).pipe(Effect.scoped),
      30_000,
    );

    it.effect(
      "requires an explicit migration even for identical output with a missing ownership record",
      () =>
        Effect.gen(function* () {
          const { fs, local, copy, generateConvex, read, run } =
            yield* singleGroup;
          yield* copy(`confect/${group}.impl.ts`);
          const build = yield* run("build", "--target", "convex");
          assert.strictEqual(build.status, 0, build.output);
          const manifest = local("confect/_generated/.confect-outputs.json");
          const wrapperPath = `convex/${group}.ts`;
          const wrapper = yield* read(wrapperPath);
          yield* fs.rename(manifest, local("backup.json"));
          const conflict = yield* generateConvex;
          assert.strictEqual(conflict.status, 1, conflict.output);
          expect(conflict.output).toContain("verified legacy Confect output");
          expect(conflict.output).not.toContain(ready);
          const preservedWrapper = yield* read(wrapperPath);
          expect(preservedWrapper).toBe(wrapper);
          const adopted = yield* fs.exists(manifest);
          expect(adopted).toBe(false);
          yield* fs.rename(local("backup.json"), manifest);
          const restored = yield* generateConvex;
          assert.strictEqual(restored.status, 0, restored.output);
        }).pipe(Effect.scoped),
      30_000,
    );

    it.effect(
      "bootstraps a custom functions root without either generated tree",
      () =>
        Effect.gen(function* () {
          const { fs, local, copy, write, read, generateConvex } =
            yield* singleGroup;
          yield* copy(`confect/${group}.impl.ts`);
          yield* write("convex.json", '{"functions":"./functions/"}');
          yield* fs.rename(local("convex"), local("functions"));
          yield* write(
            "confect/app.ts",
            `import { defineApp } from "convex/server";
import workpool from "@convex-dev/workpool/convex.config";
const convexApp = defineApp();
convexApp.use(workpool);
export default convexApp;`,
          );
          const { status, output } = yield* generateConvex;
          assert.strictEqual(status, 0, output);
          expect(output).toContain(ready);
          const wrapper = yield* read(`functions/${group}.ts`);
          expect(wrapper).toContain("getNumber");
          const config = yield* read("functions/convex.config.ts");
          expect(config).toContain(`from "@convex-dev/workpool/convex.config"`);
          expect(config).toContain(`from "../confect/app"`);
          expect(config).not.toContain("batch-worker");
          const schema = yield* fs.exists(local("functions/schema.ts"));
          const sdk = yield* fs.exists(local("functions/_generated"));
          const fallback = yield* fs.exists(local("convex"));
          expect(schema).toBe(true);
          expect(sdk).toBe(false);
          expect(fallback).toBe(false);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "rejects a transitive server import from a client spec before replacing the schema",
      () =>
        Effect.gen(function* () {
          const { copy, write, read, generateConvex } = yield* singleGroup;
          yield* copy(`confect/${group}.impl.ts`);
          const spec = yield* read(`confect/${group}.spec.ts`);
          yield* write(
            `confect/${group}.spec.ts`,
            `import "../shared";\n${spec}`,
          );
          yield* write("confect/shared.ts", 'import "@confect/server";');
          const original = "export default {};";
          yield* write("convex/schema.ts", original);
          const { status, output } = yield* generateConvex;
          assert.strictEqual(status, 1, output);
          expect(output).not.toContain(ready);
          expect(output).toContain("random.spec.ts");
          expect(output).toContain("shared.ts");
          expect(output).toContain("@confect/server");
          const schema = yield* read("convex/schema.ts");
          expect(schema).toBe(original);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "generates a typed example and reconciles only its own files",
      () =>
        Effect.gen(function* () {
          const { fs, local, copy, read, write, generateConvex } =
            yield* exampleConsumer;
          yield* fs.rename(
            local("confect/app.ts"),
            local("convex/convex.config.ts"),
          );
          yield* copy("convex/_generated");
          yield* write(
            "convex/auth.config.ts",
            "export default { providers: [] };",
          );
          yield* write("convex/tsconfig.json", "{}");
          const sdk = yield* fs.readDirectory(local("convex/_generated"));
          const unmanaged = [
            "convex/convex.config.ts",
            "convex/tsconfig.json",
            "convex/auth.config.ts",
            ...Array.map(sdk, (name) => `convex/_generated/${name}`),
          ];
          const snapshot = Effect.forEach(unmanaged, read, { concurrency: 1 });
          const originals = yield* snapshot;
          const first = yield* generateConvex;
          assert.strictEqual(first.status, 0, first.output);
          expect(first.output).toContain(ready);
          const email = yield* read("convex/email.ts");
          const isolate = yield* read("convex/notes_and_random/notes.ts");
          expect(email).toMatch(/^\s*["']use node["']/);
          expect(isolate).not.toContain("use node");
          yield* write("consumer.ts", typeAssertions);
          const spawner = yield* ChildProcessSpawner;
          const check = yield* spawner.spawn(
            ChildProcess.make(process.execPath, [
              compiler,
              "tsrs",
              "-p",
              local("tsconfig.json"),
            ]),
          );
          const output = yield* check.all.pipe(
            Stream.decodeText(),
            Stream.mkString,
          );
          const result = yield* check.exitCode;
          assert.strictEqual(result, 0, output);

          const schema = local("convex/schema.ts");
          const notes = local("convex/notes_and_random/notes.ts");
          const old = DateTime.toDateUtc(DateTime.makeUnsafe(1000));
          yield* fs.utimes(schema, old, old);
          yield* fs.utimes(notes, old, old);
          for (const file of ["email.spec.ts", "email.impl.ts"]) {
            yield* fs.remove(local(`confect/${file}`));
          }
          const second = yield* generateConvex;
          assert.strictEqual(second.status, 0, second.output);
          expect(
            Option.getOrThrow((yield* fs.stat(schema)).mtime).getTime(),
          ).toBeGreaterThan(1000);
          expect(Option.getOrThrow((yield* fs.stat(notes)).mtime)).toEqual(old);
          for (const file of [
            "convex/email.ts",
            "confect/_generated/registeredFunctions/email.ts",
          ]) {
            const exists = yield* fs.exists(local(file));
            assert.isFalse(exists, file);
          }
          const remaining = yield* snapshot;
          expect(remaining).toEqual(originals);
          const remainingSdk = yield* fs.readDirectory(
            local("convex/_generated"),
          );
          expect(new Set(remainingSdk)).toEqual(new Set(sdk));
        }).pipe(Effect.scoped),
      { timeout: 60_000 },
    );

    it.effect(
      "generates Workpool helpers without a functions directory or SDK",
      () =>
        Effect.gen(function* () {
          const { fs, local, run, read } = yield* exampleConsumer;
          yield* fs.remove(local("convex"));
          const { status, output } = yield* run("codegen");
          assert.strictEqual(status, 0, output);
          expect(output).toContain(ready);
          const components = yield* read("confect/_generated/components.ts");
          expect(components).toContain("@convex-dev/workpool");
          const spec = yield* read("confect/_generated/spec.ts");
          expect(spec).toContain("workpool");
          for (const file of [
            "refs.ts",
            "id.ts",
            "server.ts",
            "tables/notes.ts",
          ]) {
            const created = yield* fs.exists(
              local(`confect/_generated/${file}`),
            );
            expect(created).toBe(true);
          }
          for (const file of [
            "convex",
            "confect/_generated/convexSchema.ts",
            "confect/_generated/registeredFunctions",
          ]) {
            const created = yield* fs.exists(local(file));
            expect(created).toBe(false);
          }
        }).pipe(Effect.scoped),
      30_000,
    );

    it.effect(
      "reports Workpool's missing SDK imports instead of inventing bindings",
      () =>
        Effect.gen(function* () {
          const { fs, local, copy, generateConvex } = yield* exampleConsumer;
          const { status, output } = yield* generateConvex;
          assert.strictEqual(status, 1, output);
          expect(output).not.toContain(ready);
          expect(output).toContain("workpool.ts:");
          expect(output).toContain("../convex/_generated/api");
          expect(output).toContain("Run convex codegen");
          const components = yield* fs.exists(
            local("confect/_generated/components.ts"),
          );
          const sdk = yield* fs.exists(local("convex/_generated"));
          const config = fs.exists(local("convex/convex.config.ts"));
          const beforeSdk = yield* config;
          expect(beforeSdk).toBe(false);
          expect(components).toBe(false);
          expect(sdk).toBe(false);
          yield* fs.makeDirectory(local("convex/_generated"));
          yield* copy("convex/_generated/api.js");
          const missingServer = yield* generateConvex;
          assert.strictEqual(missingServer.status, 1, missingServer.output);
          expect(missingServer.output).toContain("workpool.ts:");
          expect(missingServer.output).toContain("../convex/_generated/server");
          expect(missingServer.output).not.toContain(ready);
          yield* copy("convex/_generated/server.js");
          const repaired = yield* generateConvex;
          assert.strictEqual(repaired.status, 0, repaired.output);
          expect(repaired.output).toContain(ready);
          const afterSdk = yield* config;
          expect(afterSdk).toBe(true);
          const generatedComponents = yield* fs.exists(
            local("confect/_generated/components.ts"),
          );
          expect(generatedComponents).toBe(true);
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );

    it.effect(
      "keeps dev --target convex local and recovers from an incomplete group without a restart",
      () =>
        Effect.gen(function* () {
          const { fs, local, copy, read, write, start, connection } =
            yield* singleGroup;
          yield* write(
            "confect/app.ts",
            `import { defineApp } from "convex/server"; export default defineApp();`,
          );
          const child = yield* start("dev", "--target", "convex");
          const lines = yield* child.all.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.toQueue({ capacity: 128 }),
          );
          const until = Effect.fnUntraced(function* (text: string) {
            while (true) {
              const line = yield* Queue.take(lines);
              if (String.includes(line, text)) {
                return;
              }
              expect(line).not.toContain(ready);
            }
          });
          yield* until("random.impl.ts");
          const partialConfig = yield* fs.exists(
            local("convex/convex.config.ts"),
          );
          expect(partialConfig).toBe(false);
          yield* copy(`confect/${group}.impl.ts`);
          yield* until(ready);
          const config = yield* read("convex/convex.config.ts");
          expect(config).toContain(`from "../confect/app"`);
          const wrapper = yield* read(`convex/${group}.ts`);
          const sdk = yield* fs.exists(local("convex/_generated"));
          const running = yield* child.isRunning;
          expect(wrapper).toContain("getNumber");
          expect(sdk).toBe(false);
          expect(running).toBe(true);
          expect(connection).not.toHaveBeenCalled();
        }).pipe(Effect.scoped),
      { timeout: 30_000 },
    );
  },
);
