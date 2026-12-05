import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import { Path } from "effect/Path";
import * as Schema from "effect/Schema";

const PackageManifest = Schema.fromJsonString(
  Schema.Struct({ version: Schema.String }),
);

const ProjectManifest = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    private: Schema.Boolean,
    type: Schema.String,
    dependencies: Schema.Struct({ convex: Schema.String }),
  }),
);

const readTokenFunction = makeFunctionReference<
  "query",
  Record<string, never>,
  string | null
>("token:read");

const tokenModule = `import { queryGeneric } from "convex/server";

export const read = queryGeneric({
  args: {},
  handler: async () => process.env.TOKEN ?? null,
});
`;

/**
 * Writes the smallest Convex project that `Convex.Code` can push to a cloud
 * deployment into a scoped temporary directory, and returns the directory. Its
 * one query, `token:read`, returns the deployment's `TOKEN` variable. The
 * project links the `convex` package that this package installs, so a push
 * needs no install and leaves the repository untouched when `convex deploy`
 * generates code.
 */
export const makeProject = Effect.gen(function* () {
  const fileSystem = yield* FileSystem;
  const path = yield* Path;
  const directory = yield* fileSystem.makeTempDirectoryScoped();
  const installedConvex = yield* fileSystem.realPath(
    path.join(import.meta.dirname, "../../node_modules/convex"),
  );
  const { version } = yield* fileSystem
    .readFileString(path.join(installedConvex, "package.json"))
    .pipe(Effect.flatMap(Schema.decodeUnknownEffect(PackageManifest)));
  yield* fileSystem.makeDirectory(path.join(directory, "convex"));
  yield* fileSystem.makeDirectory(path.join(directory, "node_modules"));
  yield* fileSystem.symlink(
    installedConvex,
    path.join(directory, "node_modules", "convex"),
  );
  const projectManifest = yield* Schema.encodeEffect(ProjectManifest)({
    name: "cloud-push",
    private: true,
    type: "module",
    dependencies: { convex: version },
  });
  yield* fileSystem.writeFileString(
    path.join(directory, "package.json"),
    projectManifest,
  );
  yield* fileSystem.writeFileString(
    path.join(directory, "convex", "token.ts"),
    tokenModule,
  );
  return directory;
});

/**
 * Calls the pushed `token:read` query on the deployment at `url`.
 */
export const readToken = (url: string) =>
  Effect.promise(() => new ConvexHttpClient(url).query(readTokenFunction, {}));
