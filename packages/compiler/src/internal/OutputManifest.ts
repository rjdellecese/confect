import * as Source from "../Source.ts";
import * as Array from "effect/Array";
import * as Bytes from "effect/Bytes";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { WebCrypto } from "effect/crypto";
import * as Hex from "effect/encoding/Hex";
import type * as ConvexModule from "./ConvexModule";

const ModifiedOutputErrorTypeId =
  "~@confect/compiler/ConvexModules/ModifiedOutputError";

/**
 * An owned output no longer matches the last write. This includes edited
 * wrappers whose source was removed.
 *
 * @category Errors
 */
export class ModifiedOutputError extends Schema.TaggedError<ModifiedOutputError>()(
  "ModifiedOutputError",
  {
    absoluteFilePath: Source.FileSystemPath,
    manifestFilePath: Source.FileSystemPath,
  },
) {
  readonly [ModifiedOutputErrorTypeId] = ModifiedOutputErrorTypeId;
  static is(value: unknown): value is ModifiedOutputError {
    return Predicate.hasProperty(value, ModifiedOutputErrorTypeId);
  }
  get dependencyPaths() {
    return [this.absoluteFilePath, this.manifestFilePath] as const;
  }
  override get message() {
    return `${this.absoluteFilePath}: Generated output does not match ${this.manifestFilePath}. Save your changes elsewhere and restore the matching files and manifest before retrying.`;
  }
}

const InvalidManifestErrorTypeId =
  "~@confect/compiler/ConvexModules/InvalidManifestError";

/**
 * The ownership manifest is not in the compiler's format. Restore it together
 * with the corresponding generated files before retrying.
 *
 * @category Errors
 */
export class InvalidManifestError extends Schema.TaggedError<InvalidManifestError>()(
  "InvalidManifestError",
  { manifestFilePath: Source.FileSystemPath },
) {
  readonly [InvalidManifestErrorTypeId] = InvalidManifestErrorTypeId;
  static is(value: unknown): value is InvalidManifestError {
    return Predicate.hasProperty(value, InvalidManifestErrorTypeId);
  }
  get dependencyPaths() {
    return [this.manifestFilePath] as const;
  }
  override get message() {
    return `${this.manifestFilePath}: Restore the Confect ownership manifest with its generated files.`;
  }
}

const ModulePath = Source.LogicalModulePath.check(
  Schema.isPattern(/^(?!\/|[A-Za-z]:|.*\\|(?:.*\/)?\.\.?(?:\/|$)).+\.ts$/u),
);

/**
 * @internal
 */
export const isModulePath = Schema.is(ModulePath);

/**
 * @internal
 */
export const OutputDigest = Schema.String.check(
  Schema.isPattern(/^[a-f0-9]{64}$/u),
).pipe(Schema.brand("@confect/compiler/OutputDigest"));

const Manifest = Schema.fromJsonString(
  Schema.Struct({
    format: Schema.Literal("@confect/compiler/2"),
    files: Schema.Record(ModulePath, OutputDigest),
  }),
);

interface OutputManifest {
  readonly sourceText: string;
  readonly files: (typeof Manifest.Type)["files"];
}

/**
 * @internal
 */
export type InstalledFiles = HashMap.HashMap<
  Source.LogicalModulePath,
  typeof OutputDigest.Type
>;

/**
 * @internal
 */
export const digest = Effect.fnUntraced(function* (
  logicalModulePath: Source.LogicalModulePath,
  contents: Uint8Array | string,
) {
  const crypto = yield* WebCrypto.WebCrypto;
  const encoder = new TextEncoder();
  const bytes = Bytes.concat([
    encoder.encode(`${logicalModulePath}\0`),
    Match.value(contents).pipe(
      Match.when(Match.string, (sourceText) => encoder.encode(sourceText)),
      Match.orElse((fileBytes: Uint8Array) => fileBytes),
    ),
  ]);
  const checksum = yield* Effect.promise(() =>
    crypto.subtle.digest("SHA-256", bytes),
  );
  return OutputDigest.make(Hex.encode(new Uint8Array(checksum)));
});

/**
 * @internal
 */
export const verify = Effect.fn("OutputManifest.verify")(function* (
  { absoluteFilePath, logicalModulePath }: ConvexModule.FileOrigin,
  expectedDigest: typeof OutputDigest.Type,
  manifestFilePath: Source.FileSystemPath,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const contents = yield* fileSystem.readFile(absoluteFilePath);
  if ((yield* digest(logicalModulePath, contents)) !== expectedDigest) {
    return yield* ModifiedOutputError.make({
      absoluteFilePath,
      manifestFilePath,
    });
  }
});

/**
 * @internal
 */
export const filePath = (path: Path.Path, confectDirectory: string) =>
  Source.FileSystemPath.make(
    path.join(confectDirectory, "_generated", ".confect-outputs.json"),
  );

/**
 * @internal
 */
export const encode = (
  manifestFilePath: Source.FileSystemPath,
  installedFiles: InstalledFiles,
) =>
  Schema.encodeEffect(Manifest)({
    format: "@confect/compiler/2",
    files: installedFiles.pipe(
      HashMap.toEntries,
      Array.sort(
        Order.mapInput(
          String.Order,
          ([logicalModulePath]: readonly [string, string]) => logicalModulePath,
        ),
      ),
      Record.fromEntries,
    ),
  }).pipe(
    Effect.mapBoth({
      onFailure: () => InvalidManifestError.make({ manifestFilePath }),
      onSuccess: (text) => `${text}\n`,
    }),
  );

/**
 * @internal
 */
export const read = Effect.fn("OutputManifest.read")(function* (
  manifestFilePath: Source.FileSystemPath,
): Effect.fn.Return<
  OutputManifest,
  InvalidManifestError | PlatformError.PlatformError,
  FileSystem.FileSystem
> {
  const fileSystem = yield* FileSystem.FileSystem;
  const contents = yield* fileSystem.readFile(manifestFilePath);
  const sourceText = new TextDecoder("utf-8", { ignoreBOM: true }).decode(
    contents,
  );
  const invalidManifestError = () =>
    InvalidManifestError.make({ manifestFilePath });
  const { files } = yield* Schema.decodeEffect(Manifest)(sourceText).pipe(
    Effect.mapError(invalidManifestError),
  );
  const installedFiles = HashMap.fromIterable(Record.toEntries(files));
  if ((yield* encode(manifestFilePath, installedFiles)) !== sourceText) {
    return yield* invalidManifestError();
  }
  return { sourceText, files };
});

/**
 * @internal
 */
export const ownsDefinition = Effect.fn("OutputManifest.ownsDefinition")(
  function* (confectDirectory: string, definition: ConvexModule.FileOrigin) {
    const path = yield* Path.Path;
    const fileSystem = yield* FileSystem.FileSystem;
    const manifestFilePath = filePath(path, confectDirectory);
    const hasEntry = (
      directory: string,
      fileName: string,
      entryType: "File" | "Directory",
    ) =>
      Effect.map(fileSystem.readDirectoryEntries(directory), (entries) =>
        Array.some(
          entries,
          ({ name, type }) => name === fileName && type === entryType,
        ),
      );
    if (
      !(yield* hasEntry(confectDirectory, "_generated", "Directory")) ||
      !(yield* hasEntry(
        path.dirname(manifestFilePath),
        path.basename(manifestFilePath),
        "File",
      ))
    ) {
      return false;
    }
    const manifest = yield* read(manifestFilePath);
    const expectedDigest = manifest.files[definition.logicalModulePath];
    if (expectedDigest === undefined) {
      return false;
    }
    yield* verify(definition, expectedDigest, manifestFilePath);
    return true;
  },
);
