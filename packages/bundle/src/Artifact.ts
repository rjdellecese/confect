/**
 * Packages a checked project for use without the original checkout. The
 * artifact contains executable JavaScript and source maps, not credentials or a
 * deployment target. Keep its contents and encoded bytes private.
 */
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { WebCrypto } from "effect/crypto";
import * as Hex from "effect/encoding/Hex";
import type * as ProjectBundle from "./ProjectBundle";
import * as ArtifactContents from "./internal/ArtifactContents";

const InvalidArtifactErrorTypeId =
  "~@confect/bundle/Artifact/InvalidArtifactError";

/**
 * A malformed or incomplete artifact. `section` identifies the failed check
 * without disclosing any code, maps or input values.
 *
 * @category Errors
 */
export class InvalidArtifactError extends Schema.TaggedError<InvalidArtifactError>()(
  "InvalidArtifactError",
  {
    section: Schema.Literals([
      "encoding",
      "contents",
      "options",
      "modules",
      "components",
    ]),
  },
) {
  readonly [InvalidArtifactErrorTypeId] = InvalidArtifactErrorTypeId;
  static is(value: unknown): value is InvalidArtifactError {
    return Predicate.hasProperty(value, InvalidArtifactErrorTypeId);
  }
  override get message() {
    return `Invalid deployment artifact: ${this.section}`;
  }
}

const UnsupportedVersionErrorTypeId =
  "~@confect/bundle/Artifact/UnsupportedVersionError";

/**
 * The reader doesn't support this artifact format version.
 *
 * @category Errors
 */
export class UnsupportedVersionError extends Schema.TaggedError<UnsupportedVersionError>()(
  "UnsupportedVersionError",
  { version: Schema.Int },
) {
  readonly [UnsupportedVersionErrorTypeId] = UnsupportedVersionErrorTypeId;
  static is(value: unknown): value is UnsupportedVersionError {
    return Predicate.hasProperty(value, UnsupportedVersionErrorTypeId);
  }
  override get message() {
    return `Unsupported deployment artifact version: ${this.version}`;
  }
}

const DigestMismatchErrorTypeId =
  "~@confect/bundle/Artifact/DigestMismatchError";

/**
 * The stored SHA-256 digest doesn't match the artifact's canonical contents.
 *
 * @category Errors
 */
export class DigestMismatchError extends Schema.TaggedError<DigestMismatchError>()(
  "DigestMismatchError",
  {},
) {
  readonly [DigestMismatchErrorTypeId] = DigestMismatchErrorTypeId;
  static is(value: unknown): value is DigestMismatchError {
    return Predicate.hasProperty(value, DigestMismatchErrorTypeId);
  }
  override get message() {
    return "Deployment artifact digest mismatch";
  }
}

/**
 * Failures while reading an encoded artifact offline.
 *
 * @category Errors
 */
export type DecodeError =
  | InvalidArtifactError
  | UnsupportedVersionError
  | DigestMismatchError;

/**
 * The complete root app and its child definitions, deployment settings and
 * format version. Each definition runs in the Convex isolate. Only root
 * functions and their chunks can use Node. Their `externalPackages` list names
 * the emitted package requirements, including statically resolved CommonJS
 * calls. The deployment options also include pins resolved before tree
 * shaking.
 *
 * @category Models
 */
export interface Contents extends Schema.Schema.Type<
  typeof ArtifactContents.Contents
> {}

class ArtifactProto {
  readonly #contents: Contents;
  constructor(
    contents: Contents,
    readonly digest: string,
  ) {
    this.#contents = contents;
  }
  get contents(): Contents {
    return this.#contents;
  }
}

/**
 * A verified project build. Use `digest` to identify its contents and
 * `contents` to access sensitive code and maps. Ordinary JSON serialization
 * omits the payload.
 *
 * @category Models
 *
 * @see {@link encode} to save the complete artifact.
 */
export interface Artifact extends ArtifactProto {}

const Envelope = Schema.fromJsonString(
  Schema.Struct({
    digest: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u)),
    contents: Schema.Unknown,
  }),
);
const Header = Schema.Struct({ version: Schema.Int });
const invalidEncoding = () =>
  InvalidArtifactError.make({ section: "encoding" });

const canonical = Effect.fnUntraced(function* (input: unknown) {
  const contents = yield* Schema.decodeUnknownEffect(
    ArtifactContents.Contents,
    {
      onExcessProperty: "error",
    },
  )(input).pipe(
    Effect.mapError(() => InvalidArtifactError.make({ section: "contents" })),
  );
  const text = yield* Schema.encodeEffect(
    Schema.fromJsonString(Schema.Unknown),
  )(contents).pipe(Effect.mapError(invalidEncoding));
  const crypto = yield* WebCrypto.WebCrypto;
  const bytes = new TextEncoder().encode(text);
  const checksum = yield* Effect.promise(() =>
    crypto.subtle.digest("SHA-256", bytes),
  );
  return { contents, digest: Hex.encode(new Uint8Array(checksum)) };
});

const verify = Effect.fnUntraced(function* ({
  contents,
  digest,
}: {
  readonly contents: Contents;
  readonly digest: string;
}) {
  const section = ArtifactContents.validate(contents);
  if (section !== undefined) {
    return yield* InvalidArtifactError.make({ section });
  }
  return new ArtifactProto(contents, digest);
});

/**
 * Creates a versioned artifact from a complete project build, omitting build
 * diagnostics, local filesystem dependencies and unreachable split outputs.
 * Chunk names and source map paths are normalized for transfer.
 *
 * **Gotchas**
 *
 * Application code can contain secrets. Don't hard-code credentials or log the
 * contents.
 *
 * The returned artifact is already verified. Encode it only for storage or
 * transfer. A deployment job can pass the saved bytes to `Deployment.push` from
 * `@confect/deploy`, which verifies it before uploading. Use {@link decode} if
 * you need to inspect a received artifact offline or pass the verified object
 * to another consumer, such as `@confect/alchemy`.
 *
 * **Example** (Save a release for a separate deployment job)
 *
 * ```ts
 * import { Artifact, ProjectBundle } from "@confect/bundle";
 * import { Project } from "@confect/compiler";
 * import * as NodeServices from "@effect/platform-node/NodeServices";
 * import * as Effect from "effect/Effect";
 * import * as FileSystem from "effect/FileSystem";
 *
 * const build = Effect.gen(function* () {
 *   const fs = yield* FileSystem.FileSystem;
 *   const project = yield* Project.discover(".");
 *   const projectBundle = yield* ProjectBundle.fromProject(project);
 *   const artifact = yield* Artifact.fromProjectBundle(projectBundle);
 *   const artifactBytes = yield* Artifact.encode(artifact);
 *   yield* fs.writeFile("../private/release.json", artifactBytes, {
 *     flag: "wx",
 *     mode: 0o600,
 *   });
 *   return artifact.digest;
 * });
 *
 * const digest = await Effect.runPromise(
 *   build.pipe(Effect.provide(NodeServices.layer)),
 * );
 * console.log(digest);
 * ```
 *
 * Create the private directory first. The example refuses to overwrite a file.
 * On Windows, restrict access to the directory because new files inherit its
 * permissions.
 *
 * @category Constructors
 *
 * @see {@link ProjectBundle.fromProject}
 */
export const fromProjectBundle: (
  projectBundle: ProjectBundle.ProjectBundle,
) => Effect.Effect<Artifact, InvalidArtifactError> = Effect.fn(
  "Artifact.fromProjectBundle",
)(function* (projectBundle) {
  const candidate = yield* canonical(
    ArtifactContents.fromProjectBundle(projectBundle),
  );
  return yield* verify(candidate);
});

const canonicalJson = ({ digest, contents }: Artifact) =>
  Schema.encodeEffect(Envelope)({ digest, contents }).pipe(
    Effect.mapError(invalidEncoding),
  );

/**
 * Returns the canonical UTF-8 JSON bytes for private storage or transfer. Write
 * the bytes unchanged, without a byte order mark or trailing newline.
 *
 * @category Encoding
 *
 * @see {@link decode}
 */
export const encode = (
  artifact: Artifact,
): Effect.Effect<Uint8Array, InvalidArtifactError> =>
  canonicalJson(artifact).pipe(
    Effect.map((text) => new TextEncoder().encode(text)),
  );

/**
 * Verifies the format, digest, files and dependency graph without loading the
 * project, running bundled code or contacting a deployment.
 *
 * **Gotchas**
 *
 * Pass the original file bytes. Reading as text can hide invalid UTF-8 or a
 * leading byte order mark, both of which this operation rejects.
 *
 * The digest detects changes, not who made them. Only use artifacts from a
 * trusted build.
 *
 * @category Decoding
 *
 * @see {@link encode}
 */
export const decode: (
  bytes: Uint8Array,
) => Effect.Effect<Artifact, DecodeError> = Effect.fn("Artifact.decode")(
  function* (bytes) {
    const text = yield* Effect.try({
      try: () =>
        new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
          bytes,
        ),
      catch: invalidEncoding,
    });
    const envelope = yield* Schema.decodeEffect(Envelope, {
      onExcessProperty: "error",
    })(text).pipe(Effect.mapError(invalidEncoding));
    const { version } = yield* Schema.decodeUnknownEffect(Header)(
      envelope.contents,
    ).pipe(Effect.mapError(invalidEncoding));
    if (version !== ArtifactContents.Contents.fields.version.literal) {
      return yield* UnsupportedVersionError.make({ version });
    }
    const candidate = yield* canonical(envelope.contents);
    if (candidate.digest !== envelope.digest) {
      return yield* DigestMismatchError.make({});
    }
    const artifact = yield* verify(candidate);
    if ((yield* canonicalJson(artifact)) !== text) {
      return yield* invalidEncoding();
    }
    return artifact;
  },
);
