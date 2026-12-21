import * as Array from "effect/Array";
import * as Bytes from "effect/Bytes";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { WebCrypto } from "effect/crypto";
import * as Hex from "effect/encoding/Hex";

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
  { manifestFilePath: Schema.String },
) {
  readonly [InvalidManifestErrorTypeId] = InvalidManifestErrorTypeId;
  static is(value: unknown): value is InvalidManifestError {
    return Predicate.hasProperty(value, InvalidManifestErrorTypeId);
  }
  override get message() {
    return `${this.manifestFilePath}: Restore the Confect ownership manifest with its generated files.`;
  }
}

const Fingerprint = Schema.Struct({
  logicalModulePath: Schema.String.check(
    Schema.isPattern(/^(?!\/|[A-Za-z]:|.*\\|(?:.*\/)?\.\.?(?:\/|$)).+\.ts$/u),
  ),
  digest: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u)),
});

const Manifest = Schema.fromJsonString(
  Schema.Struct({
    format: Schema.Literal("@confect/compiler/1"),
    files: Schema.Array(Fingerprint),
  }),
);

/**
 * @internal
 */
export const fingerprint = Effect.fnUntraced(function* (
  logicalModulePath: string,
  contents: Uint8Array | string,
) {
  const crypto = yield* WebCrypto.WebCrypto;
  const encoder = new TextEncoder();
  const bytes = Bytes.concat([
    encoder.encode(`${logicalModulePath}\0`),
    typeof contents === "string" ? encoder.encode(contents) : contents,
  ]);
  const digest = yield* Effect.promise(() =>
    crypto.subtle.digest("SHA-256", bytes),
  );
  return { logicalModulePath, digest: Hex.encode(new Uint8Array(digest)) };
});

const fingerprintOrder = Order.combine(
  Order.mapInput(
    String.Order,
    (file: typeof Fingerprint.Type) => file.logicalModulePath,
  ),
  Order.mapInput(String.Order, (file: typeof Fingerprint.Type) => file.digest),
);

/**
 * @internal
 */
export const encode = (files: ReadonlyArray<typeof Fingerprint.Type>) =>
  Schema.encodeEffect(Manifest)({
    format: "@confect/compiler/1",
    files: Array.dedupeAdjacentWith(
      Array.sort(files, fingerprintOrder),
      (left, right) => fingerprintOrder(left, right) === 0,
    ),
  }).pipe(
    Effect.orDie,
    Effect.map((text) => `${text}\n`),
  );

/**
 * @internal
 */
export const read = Effect.fn("OutputManifest.read")(function* (
  manifestFilePath: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const contents = yield* fileSystem.readFile(manifestFilePath);
  const sourceText = new TextDecoder("utf-8", { ignoreBOM: true }).decode(
    contents,
  );
  const invalid = () => InvalidManifestError.make({ manifestFilePath });
  const { files } = yield* Schema.decodeEffect(Manifest)(sourceText).pipe(
    Effect.mapError(invalid),
  );
  if ((yield* encode(files)) !== sourceText) {
    return yield* invalid();
  }
  return { sourceText, files };
});
