/**
 * Packages a checked project for use without the original checkout. The
 * artifact contains executable JavaScript and source maps, not credentials or a
 * deployment target. Keep its contents and encoded bytes private.
 */
import type * as Array from "effect/Array";
import type * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { WebCrypto } from "effect/crypto";
import * as Hex from "effect/encoding/Hex";
import type * as ProjectBundle from "./ProjectBundle";
import * as ArtifactContents from "./internal/ArtifactContents";
import * as ArtifactDiff from "./internal/ArtifactDiff";
import * as DefinitionGraph from "./internal/DefinitionGraph";
import * as BundleFile from "./internal/BundleFile";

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

/**
 * Schema for the lowercase SHA-256 digest of canonical artifact contents.
 *
 * @category Schemas
 */
export const Digest = Schema.String.check(
  Schema.isPattern(/^[a-f0-9]{64}$/u),
).pipe(Schema.brand("@confect/bundle/Digest"));

/**
 * The lowercase SHA-256 digest of canonical artifact contents.
 *
 * @category Models
 */
export type Digest = typeof Digest.Type;

/**
 * The unvalidated fields inside the v1 envelope. This shape does not establish
 * a digest or a valid module graph. Use {@link decode} on the original bytes to
 * obtain a checked artifact.
 *
 * @category Models
 */
export type EncodedContents = typeof ArtifactContents.Contents.Encoded;

/**
 * A module path in the deployment protocol. Checking the string alone does not
 * establish membership in an artifact.
 *
 * @category Schemas
 */
export const ModulePath = BundleFile.ModulePath;

/**
 * A definition identifier in the deployment protocol, including the root.
 *
 * @category Schemas
 */
export const DefinitionPath = DefinitionGraph.DefinitionPath;

/**
 * A component instance path in the deployment protocol, including the root.
 *
 * @category Schemas
 */
export const ComponentPath = ArtifactDiff.ComponentPath;

const ArtifactBrand = "~@confect/bundle/Artifact";
/**
 * Identifies a bundled module within a single definition.
 *
 * @category Models
 */
export type ModulePath = Contents["modules"][number]["path"];

/**
 * A component definition identifier, or the empty string for the root.
 *
 * @category Models
 */
export type DefinitionPath = Contents["components"][number]["definitionPath"];

/**
 * The chain of mount names from the root to one component instance.
 *
 * @category Models
 */
export type ComponentPath = typeof ArtifactDiff.ComponentPath.Type;

const ArtifactTypeId = Symbol.for(ArtifactBrand);
const issuer = Symbol();

abstract class ArtifactPayload {
  abstract get contents(): Contents;
}

class ArtifactProto extends ArtifactPayload implements Artifact {
  declare readonly [ArtifactBrand]: void;
  readonly #contents: Contents;
  readonly #issued: boolean;
  constructor(
    contents: Contents,
    readonly digest: Digest,
    source: typeof issuer,
  ) {
    super();
    this.#contents = contents;
    this.#issued = source === issuer;
  }
  static isLocal(value: unknown): value is Artifact {
    return Predicate.isObject(value) && #issued in value && value.#issued;
  }
  get contents(): Contents {
    return this.#contents;
  }
  get [ArtifactTypeId]() {
    return ArtifactProto.isLocal(this) ? this.#contents.version : undefined;
  }
}

/**
 * A verified project build. Use `digest` to identify its contents and
 * `contents` to access sensitive code and maps. Object spread and ordinary JSON
 * serialization omit the payload.
 *
 * @category Models
 *
 * @see {@link encode} to save the complete artifact.
 */
export interface Artifact extends ArtifactPayload {
  readonly [ArtifactBrand]: void;
  readonly digest: Digest;
}

const Envelope = Schema.fromJsonString(
  Schema.Struct({
    digest: Digest,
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
  return {
    contents,
    digest: Digest.make(Hex.encode(new Uint8Array(checksum))),
  };
});

const verify = Effect.fnUntraced(function* ({
  contents,
  digest,
}: {
  readonly contents: Contents;
  readonly digest: Digest;
}) {
  const section = ArtifactContents.validate(contents);
  if (section !== undefined) {
    return yield* InvalidArtifactError.make({ section });
  }
  return new ArtifactProto(contents, digest, issuer);
});

const verifyReceived = Effect.fnUntraced(function* (
  contents: unknown,
  digest: unknown,
) {
  const { version } = yield* Schema.decodeUnknownEffect(Header)(contents).pipe(
    Effect.mapError(invalidEncoding),
  );
  if (version !== ArtifactContents.Contents.fields.version.literal) {
    return yield* UnsupportedVersionError.make({ version });
  }
  const candidate = yield* canonical(contents);
  if (candidate.digest !== digest) {
    return yield* DigestMismatchError.make({});
  }
  return yield* verify(candidate);
});

/**
 * @internal
 */
export const check = (value: unknown): Effect.Effect<Artifact, DecodeError> => {
  if (ArtifactProto.isLocal(value)) {
    return Effect.succeed(value);
  }
  return Predicate.hasProperty(value, ArtifactTypeId) &&
    value[ArtifactTypeId] ===
      ArtifactContents.Contents.fields.version.literal &&
    Predicate.hasProperty(value, "contents") &&
    Predicate.hasProperty(value, "digest")
    ? verifyReceived(value.contents, value.digest)
    : Effect.fail(InvalidArtifactError.make({ section: "contents" }));
};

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
 * Pass the verified object directly to `Deployment.evaluate`, `Deployment.push`
 * or `@confect/alchemy`. Encode it only for storage or transfer. Use
 * {@link decode} once when reading a saved artifact.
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
 * them unchanged, without a byte order mark or trailing newline. Pass the
 * original artifact, not a spread or structured clone. Artifacts from another
 * reader are verified again before encoding.
 *
 * @category Encoding
 *
 * @see {@link decode}
 */
export const encode: (
  artifact: Artifact,
) => Effect.Effect<Uint8Array, InvalidArtifactError> = Effect.fn(
  "Artifact.encode",
)(function* (artifact) {
  const checkedArtifact = yield* check(artifact).pipe(
    Effect.mapError((error) =>
      InvalidArtifactError.is(error)
        ? error
        : InvalidArtifactError.make({ section: "contents" }),
    ),
  );
  const text = yield* canonicalJson(checkedArtifact);
  return new TextEncoder().encode(text);
});

/**
 * Verifies the format, digest, files and dependency graph without loading the
 * project, running bundled code or contacting a deployment.
 *
 * **Details**
 *
 * This reader accepts only version 1 of the canonical UTF-8 JSON format.
 * Compatibility depends on the format version, not the Confect package version.
 * Other integer versions fail with {@link UnsupportedVersionError}. Retain a
 * compatible reader if you plan to deploy the artifact later.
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
    const artifact = yield* verifyReceived(envelope.contents, envelope.digest);
    if ((yield* canonicalJson(artifact)) !== text) {
      return yield* invalidEncoding();
    }
    return artifact;
  },
);

/**
 * A file addition, removal or edit. `changed` distinguishes JavaScript, source
 * map and metadata edits, including edits that affect several at once.
 *
 * @category Models
 */
export type FileChange<Metadata> = Data.TaggedEnum<{
  Added: { readonly next: Metadata };
  Removed: { readonly previous: Metadata };
  Modified: {
    readonly previous: Metadata;
    readonly next: Metadata;
    readonly changed: Array.NonEmptyReadonlyArray<
      "source" | "sourceMap" | "metadata"
    >;
  };
}>;

/**
 * A change to a configuration module, keyed by `definitionPath` (`""` for the
 * root). Metadata includes dependencies and ordered, parent-local mount
 * declarations, even for a definition that has no mounted instance.
 *
 * @category Models
 */
export type DefinitionChange = {
  readonly definitionPath: DefinitionPath;
} & FileChange<Pick<Contents["definition"], "dependencies" | "mounts">>;

/**
 * A change to one entry point or shared chunk within a definition. Metadata
 * records the role, runtime, static and dynamic imports, and Node external
 * packages. A `Modified` file with only `"sourceMap"` in `changed` has the same
 * JavaScript and metadata.
 *
 * @category Models
 */
export type ModuleChange = {
  readonly definitionPath: DefinitionPath;
  readonly modulePath: ModulePath;
} & FileChange<ModuleMetadata>;

type ModuleMetadata<Module = Contents["modules"][number]> =
  Module extends Contents["modules"][number]
    ? Omit<Module, "path" | "source" | "sourceMap">
    : never;

/**
 * A change to the definition assigned to a slash-separated component path
 * expanded from the root. A rename appears as a removal and an addition.
 *
 * @category Models
 */
export type MountChange = Data.TaggedEnum<{
  Added: {
    readonly componentPath: ComponentPath;
    readonly definitionPath: DefinitionPath;
  };
  Removed: {
    readonly componentPath: ComponentPath;
    readonly definitionPath: DefinitionPath;
  };
  Retargeted: {
    readonly componentPath: ComponentPath;
    readonly previousDefinitionPath: DefinitionPath;
    readonly nextDefinitionPath: DefinitionPath;
  };
}>;

/**
 * The complete change list for expanded mounts, or an explicit indication that
 * expansion would exceed the per-artifact instance limit. In that case use the
 * mount declarations in {@link DefinitionChange} instead.
 *
 * @category Models
 */
export type MountDiff = Data.TaggedEnum<{
  Complete: { readonly changes: ReadonlyArray<MountChange> };
  ExpansionLimitExceeded: { readonly limit: number };
}>;

type Settings = Omit<Contents["options"], "externalPackages">;

/**
 * A changed deployment setting. A `null` Node setting leaves the choice to the
 * deployment.
 *
 * @category Models
 */
export type SettingChange = Data.TaggedEnum<{
  [Name in keyof Settings]: {
    readonly previous: Settings[Name];
    readonly next: Settings[Name];
  };
}>;

type Pin = Contents["options"]["externalPackages"][number];

/**
 * A change to an external Node package pin, including changes to its imported
 * status or dependencies without a version change.
 *
 * @category Models
 */
export type ExternalPackageChange = Data.TaggedEnum<{
  Added: { readonly next: Pin };
  Removed: { readonly previous: Pin };
  Modified: { readonly previous: Pin; readonly next: Pin };
}>;

/**
 * The differences between two supplied builds, identified by digest.
 * Definitions and their modules are compared once per definition path,
 * regardless of how many times the definition is mounted.
 *
 * @category Models
 */
export interface Diff {
  readonly previousDigest: Digest;
  readonly nextDigest: Digest;
  readonly definitions: ReadonlyArray<DefinitionChange>;
  readonly modules: ReadonlyArray<ModuleChange>;
  readonly mounts: MountDiff;
  readonly settings: ReadonlyArray<SettingChange>;
  readonly externalPackages: ReadonlyArray<ExternalPackageChange>;
}

/**
 * Compares two verified artifacts offline without running their code,
 * serializing them or contacting a deployment. Changes are sorted by path or
 * name, with root files first. Results omit JavaScript and source maps.
 *
 * **Gotchas**
 *
 * Use {@link decode} for saved bytes. This comparison trusts both artifacts; it
 * doesn't verify their origin, detect live drift, or infer changes to exports,
 * schemas, indexes or evaluated mount arguments. Names and paths can still be
 * sensitive.
 *
 * **Example** (Review a saved candidate against a retained release)
 *
 * ```ts
 * import { Artifact } from "@confect/bundle";
 * import * as Effect from "effect/Effect";
 *
 * const preview = (previousBytes: Uint8Array, nextBytes: Uint8Array) =>
 *   Effect.gen(function* () {
 *     const previous = yield* Artifact.decode(previousBytes);
 *     const next = yield* Artifact.decode(nextBytes);
 *     const changes = Artifact.diff(previous, next);
 *     return changes.modules.filter(
 *       (module) =>
 *         module._tag === "Modified" && module.changed.includes("source"),
 *     );
 *   });
 * ```
 *
 * @category Comparisons
 */
export const diff: (previous: Artifact, next: Artifact) => Diff =
  ArtifactDiff.fromArtifacts;
