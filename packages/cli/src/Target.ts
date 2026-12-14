import * as Flag from "effect/cli/Flag";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as String from "effect/String";
import * as ConfectDirectory from "./ConfectDirectory";
import * as ConvexDirectory from "./ConvexDirectory";
import * as ProjectRoot from "./ProjectRoot";
import { CONVEX_CONFIG_FILENAME } from "./ConvexConfig";
import { InvalidConvexConfigError } from "./CodegenError";

export const flags = {
  componentDir: Flag.Directory("component-dir", { mustExist: true }).pipe(
    Flag.withDescription(
      "Target a Convex component directory containing convex.config.ts, with Confect sources in its sibling confect/ directory.",
    ),
    Flag.optional,
  ),
};

const componentLayer = (directory: string) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* ProjectRoot.findFrom(directory);
      const requested = yield* fs.realPath(directory);
      const project = { get: Effect.succeed(root) };
      const functions =
        requested === root &&
        !(yield* fs.exists(path.join(requested, CONVEX_CONFIG_FILENAME)))
          ? yield* ConvexDirectory.findConvexDirectory.pipe(
              Effect.provideService(ProjectRoot.ProjectRoot, project),
            )
          : requested;
      const configPath = path.join(functions, CONVEX_CONFIG_FILENAME);
      if (!(yield* fs.exists(configPath))) {
        return yield* InvalidConvexConfigError.make({
          configPath,
          reason: "--component-dir requires a component definition.",
        });
      }
      const convex = { get: Effect.succeed(functions), component: true };
      const source = yield* ConfectDirectory.findConfectDirectory.pipe(
        Effect.provideService(ConvexDirectory.ConvexDirectory, convex),
      );
      if (
        source === functions ||
        String.startsWith(functions + path.sep)(source) ||
        String.startsWith(source + path.sep)(functions)
      ) {
        return yield* InvalidConvexConfigError.make({
          configPath,
          reason: "the component and Confect directories must not overlap.",
        });
      }
      return Layer.mergeAll(
        Layer.succeed(ProjectRoot.ProjectRoot, project),
        Layer.succeed(ConvexDirectory.ConvexDirectory, convex),
        Layer.succeed(ConfectDirectory.ConfectDirectory, {
          get: Effect.succeed(source),
        }),
      );
    }),
  );

export const layer = ({
  componentDir,
}: {
  componentDir: Option.Option<string>;
}) =>
  Option.match(componentDir, {
    onSome: componentLayer,
    onNone: () =>
      Layer.mergeAll(
        ConfectDirectory.layer,
        ProjectRoot.layer,
        ConvexDirectory.layer,
      ),
  });
