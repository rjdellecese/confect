import * as NodeAssert from "node:assert/strict";
import { ProjectBundle } from "@confect/bundle";
import { Project } from "@confect/compiler";
import * as Array from "effect/Array";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import * as Order from "effect/Order";
import { Path } from "effect/Path";
import * as Record from "effect/Record";
import * as String from "effect/String";

export { Artifact } from "@confect/bundle";

const probe = {
  "child/convex.config.ts": `
    import { defineComponent } from "convex/server";
    export default defineComponent("child");`,
  "child/state.ts": `
    import { mutation, query } from "./_generated/server";
    export const write = mutation({
      handler: async ctx => { await ctx.db.insert("items", {}); },
    });
    export const count = query({
      handler: async ctx => (await ctx.db.query("items").collect()).length,
    });`,
  "convex/probe.ts": `
    import { mutation, query } from "./_generated/server";
    import { components } from "./_generated/api";
    export const write = mutation({
      handler: ctx => ctx.runMutation(components.renamed.state.write, {}),
    });
    export const counts = query({
      handler: async ctx => [
        await ctx.runQuery(components.child.state.count, {}),
        await ctx.runQuery(components.renamed.state.count, {}),
      ],
    });`,
};

export const exampleSources = Effect.gen(function* () {
  const fileSystem = yield* FileSystem;
  const path = yield* Path;
  const exampleRoot = path.resolve(
    import.meta.dirname,
    "../../../../apps/example",
  );
  const fixtureRoot = yield* fileSystem.makeTempDirectoryScoped({
    directory: path.resolve(exampleRoot, "../.."),
    prefix: "confect-example-",
  });
  const packageRoot = path.join(fixtureRoot, "example");
  yield* fileSystem.makeDirectory(packageRoot);
  const destination = (name: string) => path.join(packageRoot, name);
  yield* fileSystem.symlink(
    path.join(exampleRoot, "node_modules"),
    destination("node_modules"),
  );
  for (const file of ["package.json", "tsconfig.json", "convex.json"]) {
    yield* fileSystem.copyFile(path.join(exampleRoot, file), destination(file));
  }
  yield* fileSystem.makeDirectory(destination("confect"));
  for (const source of yield* fileSystem.readDirectory(
    path.join(exampleRoot, "confect"),
    { recursive: true },
  )) {
    if (
      String.endsWith(source, ".ts") &&
      !String.startsWith(source, `_generated${path.sep}`)
    ) {
      yield* fileSystem.makeDirectory(
        path.dirname(destination(`confect/${source}`)),
        { recursive: true },
      );
      yield* fileSystem.copyFile(
        path.join(exampleRoot, "confect", source),
        destination(`confect/${source}`),
      );
    }
  }
  const exampleConfig = yield* fileSystem.readFileString(
    destination("confect/app.ts"),
  );
  return { fileSystem, destination, packageRoot, exampleConfig };
});

export const standaloneSources = Effect.gen(function* () {
  const { fileSystem, destination, packageRoot, exampleConfig } =
    yield* exampleSources;
  yield* fileSystem.makeDirectory(destination("confect/child"));
  yield* fileSystem.writeFileString(
    destination("confect/child/convex.config.ts"),
    probe["child/convex.config.ts"],
  );
  yield* fileSystem.writeFileString(
    destination("confect/child/state.ts"),
    probe["child/state.ts"],
  );
  yield* fileSystem.writeFileString(
    destination("confect/options.ts"),
    `export const options = { name: "renamed" };`,
  );
  yield* fileSystem.writeFileString(
    destination("confect/app.ts"),
    `${exampleConfig}
    import child from "./child/convex.config";
    import { options } from "./options";
    convexApp.use(child);
    convexApp.use(child, options);`,
  );
  return { fileSystem, destination, packageRoot };
});

export const standaloneExample = Effect.gen(function* () {
  const { fileSystem, destination, packageRoot } = yield* standaloneSources;
  const project = yield* Project.discover(packageRoot);
  const projectBundle = yield* ProjectBundle.fromProject(project);
  for (const directory of [
    "convex",
    "confect/_generated",
    "confect/child/_generated",
  ]) {
    const exists = yield* fileSystem.exists(destination(directory));
    NodeAssert.equal(exists, false);
  }
  for (const input of [
    "confect/app.ts",
    "confect/options.ts",
    "confect/child/convex.config.ts",
    "convex/convex.config.ts",
  ]) {
    NodeAssert.ok(
      Array.contains(projectBundle.dependencyPaths, destination(input)),
      input,
    );
  }
  return projectBundle;
});

export const cleanExample = Effect.gen(function* () {
  const { fileSystem, destination, packageRoot, exampleConfig } =
    yield* exampleSources;
  for (const directory of ["convex", "child"]) {
    yield* fileSystem.makeDirectory(destination(directory));
  }
  yield* fileSystem.remove(destination("confect/app.ts"));
  yield* fileSystem.writeFileString(
    destination("convex/convex.config.ts"),
    `${exampleConfig}
    import child from "../child/convex.config";
    convexApp.use(child);
    convexApp.use(child, { name: "renamed" });`,
  );
  for (const [file, source] of Record.toEntries(probe)) {
    yield* fileSystem.writeFileString(destination(file), source);
  }
  const project = yield* Project.discover(packageRoot);
  const projectBundle = yield* ProjectBundle.fromProject(project).pipe(
    Effect.tapError((error) => Console.error(error.message)),
  );
  for (const directory of ["confect", "convex", "child"]) {
    const generated = yield* fileSystem.exists(
      destination(`${directory}/_generated`),
    );
    NodeAssert.equal(generated, false);
  }
  const rootFiles = yield* fileSystem.readDirectory(destination("convex"));
  NodeAssert.deepEqual(Array.sort(rootFiles, Order.String), [
    "convex.config.ts",
    "probe.ts",
  ]);
  return projectBundle;
});
