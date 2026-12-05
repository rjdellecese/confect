import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { Path } from "effect/Path";
import * as Schema from "effect/Schema";

const Manifest = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    bin: Schema.Record(Schema.String, Schema.String),
  }),
);

/**
 * A temporary backend workspace whose `node_modules` holds the manifests of the
 * `convex` and `@confect/cli` packages. Returns the workspace and the path of
 * the script each package declares for its command.
 */
export const workspace = Effect.gen(function* () {
  const services = yield* Layer.build(NodeServices.layer);
  const fileSystem = Context.get(services, FileSystem);
  const path = Context.get(services, Path);
  const workingDirectory = yield* fileSystem.makeTempDirectoryScoped({
    prefix: "confect-code-",
  });
  const install = Effect.fn(function* (
    name: string,
    command: string,
    script: string,
  ) {
    const directory = path.join(workingDirectory, "node_modules", name);
    yield* fileSystem.makeDirectory(directory, { recursive: true });
    const manifest = yield* Schema.encodeEffect(Manifest)({
      name,
      bin: { [command]: script },
    });
    yield* fileSystem.writeFileString(
      path.join(directory, "package.json"),
      manifest,
    );
    return path.join(directory, script);
  });
  return {
    cwd: workingDirectory,
    scripts: {
      convex: yield* install("convex", "convex", "bin/main.js"),
      confect: yield* install("@confect/cli", "confect", "cli.js"),
    },
  };
});
