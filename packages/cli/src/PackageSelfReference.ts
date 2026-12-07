import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as RegExp from "effect/RegExp";
import * as Schema from "effect/Schema";
import * as BuildError from "./BuildError";

export const PackageSelfReference = Schema.String.pipe(
  Schema.brand("PackageSelfReference"),
);
export type PackageSelfReference = typeof PackageSelfReference.Type;

/**
 * Matches the package's own name and its subpaths, which resolve through its
 * `exports` rather than a dependency.
 *
 * @internal
 */
export const pattern = (reference: PackageSelfReference): globalThis.RegExp =>
  new globalThis.RegExp(`^${RegExp.escape(reference)}(?:/|$)`);

const PackageMetadata = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.optionalKey(PackageSelfReference),
    exports: Schema.optionalKey(Schema.Unknown),
  }),
);

/**
 * @internal
 */
export const discover = Effect.fnUntraced(
  function* (directory: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const start = path.resolve(directory);
    const root = path.parse(start).root;
    const directories = Array.append(
      Array.unfold(start, (current) =>
        current === root
          ? Option.none()
          : Option.some([current, path.dirname(current)] as const),
      ),
      root,
    );
    const nearest = yield* Effect.findFirst(directories, (current) =>
      fs.exists(path.join(current, "package.json")),
    );
    if (Option.isNone(nearest)) {
      return Option.none<PackageSelfReference>();
    }
    const contents = yield* fs.readFileString(
      path.join(nearest.value, "package.json"),
    );
    const metadata = yield* Schema.decodeEffect(PackageMetadata)(contents);
    if (
      metadata.name === undefined ||
      metadata.name.length === 0 ||
      metadata.exports === undefined ||
      metadata.exports === null
    ) {
      return Option.none<PackageSelfReference>();
    } else {
      return Option.some(metadata.name);
    }
  },
  Effect.mapError((cause) => BuildError.BundlerError.make({ cause })),
);
