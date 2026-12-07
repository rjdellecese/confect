import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import { Path } from "effect/Path";

export { AppFunctions } from "./app/confect/stack.js";

/**
 * What every function of the fixture application returns: the values its
 * `Settings` binding read in the deployed function.
 */
export interface Settings {
  readonly greeting: string;
  readonly token: string;
  readonly region: string;
}

/**
 * The values that the `Settings` binding records at deploy, which every
 * deployed function reads back.
 */
export const boundSettings = {
  greeting: "Howdy from the stack",
  token: "bound-token",
} as const;

const inQuery = makeFunctionReference<"query", Record<string, never>, Settings>(
  "groups/bound:inQuery",
);
const inMutation = makeFunctionReference<
  "mutation",
  Record<string, never>,
  Settings
>("groups/bound:inMutation");
const inAction = makeFunctionReference<
  "action",
  Record<string, never>,
  Settings
>("groups/bound:inAction");
const inNodeAction = makeFunctionReference<
  "action",
  Record<string, never>,
  Settings
>("boundNode:inNodeAction");

/**
 * Copies the fixture application in `./app`, a Confect project whose functions
 * read a `Settings` binding from `confect/dependencies.ts`, into a scoped
 * temporary directory, and returns the directory.
 *
 * **Details**
 *
 * The copy links the packages that the fixture's workspace package installs, so
 * a deploy needs no install, and what `confect codegen` and `convex deploy`
 * generate, or a test rewrites, stays out of the repository.
 */
export const makeProject = Effect.gen(function* () {
  const fileSystem = yield* FileSystem;
  const path = yield* Path;
  const source = path.join(import.meta.dirname, "app");
  const directory = yield* fileSystem.makeTempDirectoryScoped({
    prefix: "confect-alchemy-app-",
  });
  yield* Effect.forEach(
    ["confect", "convex"],
    (name) =>
      fileSystem.copy(path.join(source, name), path.join(directory, name)),
    { concurrency: 1 },
  );
  yield* Effect.forEach(
    ["convex.json", "package.json"],
    (name) =>
      fileSystem.copyFile(path.join(source, name), path.join(directory, name)),
    { concurrency: 1 },
  );
  yield* fileSystem.remove(path.join(directory, "convex", "_generated"), {
    recursive: true,
    force: true,
  });
  yield* fileSystem.symlink(
    path.join(source, "node_modules"),
    path.join(directory, "node_modules"),
  );
  return directory;
});

/**
 * Calls the fixture application's query, mutation, action, and Node action on
 * the deployment at `url`, and returns what each read from its binding.
 */
export const readSettings = (url: string) =>
  Effect.suspend(() => {
    const client = new ConvexHttpClient(url);
    return Effect.all(
      {
        query: Effect.promise(() => client.query(inQuery, {})),
        mutation: Effect.promise(() => client.mutation(inMutation, {})),
        action: Effect.promise(() => client.action(inAction, {})),
        nodeAction: Effect.promise(() => client.action(inNodeAction, {})),
      },
      { concurrency: 1 },
    );
  });
