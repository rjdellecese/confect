import * as String from "effect/String";
import * as Array from "effect/Array";
import { pipe } from "effect/Function";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Predicate from "effect/Predicate";
import { BuildError, isBuildError } from "./BuildError";
import { PathInUseError } from "./PathInUseError";
import { SnapshotError } from "./SnapshotError";
import * as Ansi from "./Ansi";
import { formatPath, renderBuildError } from "./log";

// --- Variants ---

const MissingImplFileErrorTypeId =
  "~@confect/cli/CodegenError/MissingImplFileError";

export class MissingImplFileError extends Schema.TaggedError<MissingImplFileError>()(
  "MissingImplFileError",
  {
    specPath: Schema.String,
    expectedImplPath: Schema.String,
  },
) {
  /**
   * Marks this value as a missing impl file error for runtime guards.
   */
  readonly [MissingImplFileErrorTypeId] = MissingImplFileErrorTypeId;

  /**
   * Returns `true` when the value is a `MissingImplFileError`.
   */
  static is(u: unknown): u is MissingImplFileError {
    return Predicate.hasProperty(u, MissingImplFileErrorTypeId);
  }
}

const MissingSpecFileErrorTypeId =
  "~@confect/cli/CodegenError/MissingSpecFileError";

export class MissingSpecFileError extends Schema.TaggedError<MissingSpecFileError>()(
  "MissingSpecFileError",
  {
    implPath: Schema.String,
    expectedSpecPath: Schema.String,
  },
) {
  /**
   * Marks this value as a missing spec file error for runtime guards.
   */
  readonly [MissingSpecFileErrorTypeId] = MissingSpecFileErrorTypeId;

  /**
   * Returns `true` when the value is a `MissingSpecFileError`.
   */
  static is(u: unknown): u is MissingSpecFileError {
    return Predicate.hasProperty(u, MissingSpecFileErrorTypeId);
  }
}

const SpecMissingDefaultGroupSpecErrorTypeId =
  "~@confect/cli/CodegenError/SpecMissingDefaultGroupSpecError";

export class SpecMissingDefaultGroupSpecError extends Schema.TaggedError<SpecMissingDefaultGroupSpecError>()(
  "SpecMissingDefaultGroupSpecError",
  {
    specPath: Schema.String,
  },
) {
  /**
   * Marks this value as a missing default group spec error for runtime guards.
   */
  readonly [SpecMissingDefaultGroupSpecErrorTypeId] =
    SpecMissingDefaultGroupSpecErrorTypeId;

  /**
   * Returns `true` when the value is a `SpecMissingDefaultGroupSpecError`.
   */
  static is(u: unknown): u is SpecMissingDefaultGroupSpecError {
    return Predicate.hasProperty(u, SpecMissingDefaultGroupSpecErrorTypeId);
  }
}

const SpecImportsServerErrorTypeId =
  "~@confect/cli/CodegenError/SpecImportsServerError";

export class SpecImportsServerError extends Schema.TaggedError<SpecImportsServerError>()(
  "SpecImportsServerError",
  {
    specPath: Schema.String,
    importerPaths: Schema.Array(Schema.String),
  },
) {
  /**
   * Marks this value as a spec server import error for runtime guards.
   */
  readonly [SpecImportsServerErrorTypeId] = SpecImportsServerErrorTypeId;

  /**
   * Returns `true` when the value is a `SpecImportsServerError`.
   */
  static is(u: unknown): u is SpecImportsServerError {
    return Predicate.hasProperty(u, SpecImportsServerErrorTypeId);
  }
}

const InvalidMiddlewareAttachmentErrorTypeId =
  "~@confect/cli/CodegenError/InvalidMiddlewareAttachmentError";

export class InvalidMiddlewareAttachmentError extends Schema.TaggedError<InvalidMiddlewareAttachmentError>()(
  "InvalidMiddlewareAttachmentError",
  {
    specPath: Schema.String,
    message: Schema.String,
  },
) {
  /**
   * Marks this value as an invalid middleware attachment error for runtime
   * guards.
   */
  readonly [InvalidMiddlewareAttachmentErrorTypeId] =
    InvalidMiddlewareAttachmentErrorTypeId;

  /**
   * Returns `true` when the value is an `InvalidMiddlewareAttachmentError`.
   */
  static is(u: unknown): u is InvalidMiddlewareAttachmentError {
    return Predicate.hasProperty(u, InvalidMiddlewareAttachmentErrorTypeId);
  }
}

const InvalidContextReuseErrorTypeId =
  "~@confect/cli/CodegenError/InvalidContextReuseError";

export class InvalidContextReuseError extends Schema.TaggedError<InvalidContextReuseError>()(
  "InvalidContextReuseError",
  {
    specPath: Schema.String,
    groupPath: Schema.String,
    reason: Schema.Literals([
      "InvalidOption",
      "NodeRuntime",
      "ReservedFunctionName",
    ]),
  },
) {
  /**
   * Marks this value as an invalid context reuse error for runtime guards.
   */
  readonly [InvalidContextReuseErrorTypeId] = InvalidContextReuseErrorTypeId;

  /**
   * Returns `true` when the value is an `InvalidContextReuseError`.
   */
  static is(u: unknown): u is InvalidContextReuseError {
    return Predicate.hasProperty(u, InvalidContextReuseErrorTypeId);
  }
}

const ImplMissingSpecImportErrorTypeId =
  "~@confect/cli/CodegenError/ImplMissingSpecImportError";

export class ImplMissingSpecImportError extends Schema.TaggedError<ImplMissingSpecImportError>()(
  "ImplMissingSpecImportError",
  {
    implPath: Schema.String,
    expectedSpecPath: Schema.String,
  },
) {
  /**
   * Marks this value as a missing spec import error for runtime guards.
   */
  readonly [ImplMissingSpecImportErrorTypeId] =
    ImplMissingSpecImportErrorTypeId;

  /**
   * Returns `true` when the value is an `ImplMissingSpecImportError`.
   */
  static is(u: unknown): u is ImplMissingSpecImportError {
    return Predicate.hasProperty(u, ImplMissingSpecImportErrorTypeId);
  }
}

const ImplMissingDefaultLayerErrorTypeId =
  "~@confect/cli/CodegenError/ImplMissingDefaultLayerError";

export class ImplMissingDefaultLayerError extends Schema.TaggedError<ImplMissingDefaultLayerError>()(
  "ImplMissingDefaultLayerError",
  {
    implPath: Schema.String,
  },
) {
  /**
   * Marks this value as a missing default layer error for runtime guards.
   */
  readonly [ImplMissingDefaultLayerErrorTypeId] =
    ImplMissingDefaultLayerErrorTypeId;

  /**
   * Returns `true` when the value is an `ImplMissingDefaultLayerError`.
   */
  static is(u: unknown): u is ImplMissingDefaultLayerError {
    return Predicate.hasProperty(u, ImplMissingDefaultLayerErrorTypeId);
  }
}

const ImplNotFinalizedErrorTypeId =
  "~@confect/cli/CodegenError/ImplNotFinalizedError";

export class ImplNotFinalizedError extends Schema.TaggedError<ImplNotFinalizedError>()(
  "ImplNotFinalizedError",
  {
    implPath: Schema.String,
  },
) {
  /**
   * Marks this value as an unfinalized impl error for runtime guards.
   */
  readonly [ImplNotFinalizedErrorTypeId] = ImplNotFinalizedErrorTypeId;

  /**
   * Returns `true` when the value is an `ImplNotFinalizedError`.
   */
  static is(u: unknown): u is ImplNotFinalizedError {
    return Predicate.hasProperty(u, ImplNotFinalizedErrorTypeId);
  }
}

const ImplMissingFunctionsErrorTypeId =
  "~@confect/cli/CodegenError/ImplMissingFunctionsError";

export class ImplMissingFunctionsError extends Schema.TaggedError<ImplMissingFunctionsError>()(
  "ImplMissingFunctionsError",
  {
    implPath: Schema.String,
    groupPath: Schema.String,
    missingFunctionNames: Schema.Array(Schema.String),
  },
) {
  /**
   * Marks this value as a missing functions error for runtime guards.
   */
  readonly [ImplMissingFunctionsErrorTypeId] = ImplMissingFunctionsErrorTypeId;

  /**
   * Returns `true` when the value is an `ImplMissingFunctionsError`.
   */
  static is(u: unknown): u is ImplMissingFunctionsError {
    return Predicate.hasProperty(u, ImplMissingFunctionsErrorTypeId);
  }
}

const ImplUnknownFunctionErrorTypeId =
  "~@confect/cli/CodegenError/ImplUnknownFunctionError";

export class ImplUnknownFunctionError extends Schema.TaggedError<ImplUnknownFunctionError>()(
  "ImplUnknownFunctionError",
  {
    implPath: Schema.String,
    groupPath: Schema.String,
    functionNames: Schema.Array(Schema.String),
    specFunctionNames: Schema.Array(Schema.String),
  },
) {
  /**
   * Marks this value as an unknown function error for runtime guards.
   */
  readonly [ImplUnknownFunctionErrorTypeId] = ImplUnknownFunctionErrorTypeId;

  /**
   * Returns `true` when the value is an `ImplUnknownFunctionError`.
   */
  static is(u: unknown): u is ImplUnknownFunctionError {
    return Predicate.hasProperty(u, ImplUnknownFunctionErrorTypeId);
  }
}

const ImplMissingMiddlewareErrorTypeId =
  "~@confect/cli/CodegenError/ImplMissingMiddlewareError";

export class ImplMissingMiddlewareError extends Schema.TaggedError<ImplMissingMiddlewareError>()(
  "ImplMissingMiddlewareError",
  {
    implPath: Schema.String,
    groupPath: Schema.String,
    missingMiddlewareKeys: Schema.Array(Schema.String),
  },
) {
  /**
   * Marks this value as a missing middleware error for runtime guards.
   */
  readonly [ImplMissingMiddlewareErrorTypeId] =
    ImplMissingMiddlewareErrorTypeId;

  /**
   * Returns `true` when the value is an `ImplMissingMiddlewareError`.
   */
  static is(u: unknown): u is ImplMissingMiddlewareError {
    return Predicate.hasProperty(u, ImplMissingMiddlewareErrorTypeId);
  }
}

const ParentChildNameCollisionErrorTypeId =
  "~@confect/cli/CodegenError/ParentChildNameCollisionError";

export class ParentChildNameCollisionError extends Schema.TaggedError<ParentChildNameCollisionError>()(
  "ParentChildNameCollisionError",
  {
    parentSpecPath: Schema.String,
    childSpecPath: Schema.String,
    collisionName: Schema.String,
    collisionKind: Schema.Literals(["function", "group"]),
  },
) {
  /**
   * Marks this value as a parent and child name collision error for runtime
   * guards.
   */
  readonly [ParentChildNameCollisionErrorTypeId] =
    ParentChildNameCollisionErrorTypeId;

  /**
   * Returns `true` when the value is a `ParentChildNameCollisionError`.
   */
  static is(u: unknown): u is ParentChildNameCollisionError {
    return Predicate.hasProperty(u, ParentChildNameCollisionErrorTypeId);
  }
}

const InvalidTableDefaultExportErrorTypeId =
  "~@confect/cli/CodegenError/InvalidTableDefaultExportError";

export class InvalidTableDefaultExportError extends Schema.TaggedError<InvalidTableDefaultExportError>()(
  "InvalidTableDefaultExportError",
  {
    tablePath: Schema.String,
  },
) {
  /**
   * Marks this value as an invalid table default export error for runtime
   * guards.
   */
  readonly [InvalidTableDefaultExportErrorTypeId] =
    InvalidTableDefaultExportErrorTypeId;

  /**
   * Returns `true` when the value is an `InvalidTableDefaultExportError`.
   */
  static is(u: unknown): u is InvalidTableDefaultExportError {
    return Predicate.hasProperty(u, InvalidTableDefaultExportErrorTypeId);
  }
}

const InvalidTableFilenameErrorTypeId =
  "~@confect/cli/CodegenError/InvalidTableFilenameError";

export class InvalidTableFilenameError extends Schema.TaggedError<InvalidTableFilenameError>()(
  "InvalidTableFilenameError",
  {
    tablePath: Schema.String,
    reason: Schema.String,
  },
) {
  /**
   * Marks this value as an invalid table filename error for runtime guards.
   */
  readonly [InvalidTableFilenameErrorTypeId] = InvalidTableFilenameErrorTypeId;

  /**
   * Returns `true` when the value is an `InvalidTableFilenameError`.
   */
  static is(u: unknown): u is InvalidTableFilenameError {
    return Predicate.hasProperty(u, InvalidTableFilenameErrorTypeId);
  }
}

const DuplicateTableNameErrorTypeId =
  "~@confect/cli/CodegenError/DuplicateTableNameError";

export class DuplicateTableNameError extends Schema.TaggedError<DuplicateTableNameError>()(
  "DuplicateTableNameError",
  {
    // Every table name that more than one file resolves to, each paired with
    // the colliding file paths. All collisions are captured in a single pass
    // so the user can fix them together rather than re-running codegen once
    // per conflict.
    collisions: Schema.Array(
      Schema.Struct({
        tableName: Schema.String,
        tablePaths: Schema.Array(Schema.String),
      }),
    ),
  },
) {
  /**
   * Marks this value as a duplicate table name error for runtime guards.
   */
  readonly [DuplicateTableNameErrorTypeId] = DuplicateTableNameErrorTypeId;

  /**
   * Returns `true` when the value is a `DuplicateTableNameError`.
   */
  static is(u: unknown): u is DuplicateTableNameError {
    return Predicate.hasProperty(u, DuplicateTableNameErrorTypeId);
  }
}

const LegacySchemaFileErrorTypeId =
  "~@confect/cli/CodegenError/LegacySchemaFileError";

export class LegacySchemaFileError extends Schema.TaggedError<LegacySchemaFileError>()(
  "LegacySchemaFileError",
  {
    schemaPath: Schema.String,
  },
) {
  /**
   * Marks this value as a legacy schema file error for runtime guards.
   */
  readonly [LegacySchemaFileErrorTypeId] = LegacySchemaFileErrorTypeId;

  /**
   * Returns `true` when the value is a `LegacySchemaFileError`.
   */
  static is(u: unknown): u is LegacySchemaFileError {
    return Predicate.hasProperty(u, LegacySchemaFileErrorTypeId);
  }
}

const ConflictingDocNameErrorTypeId =
  "~@confect/cli/CodegenError/ConflictingDocNameError";

export class ConflictingDocNameError extends Schema.TaggedError<ConflictingDocNameError>()(
  "ConflictingDocNameError",
  {
    collisions: Schema.Array(
      Schema.Struct({
        docName: Schema.String,
        tableNames: Schema.Array(Schema.String),
      }),
    ),
  },
) {
  /**
   * Marks this value as a conflicting doc name error for runtime guards.
   */
  readonly [ConflictingDocNameErrorTypeId] = ConflictingDocNameErrorTypeId;

  /**
   * Returns `true` when the value is a `ConflictingDocNameError`.
   */
  static is(u: unknown): u is ConflictingDocNameError {
    return Predicate.hasProperty(u, ConflictingDocNameErrorTypeId);
  }
}

const InvalidConvexConfigErrorTypeId =
  "~@confect/cli/CodegenError/InvalidConvexConfigError";

export class InvalidConvexConfigError extends Schema.TaggedError<InvalidConvexConfigError>()(
  "InvalidConvexConfigError",
  {
    configPath: Schema.String,
    reason: Schema.String,
  },
) {
  /**
   * Marks this value as an invalid Convex config error for runtime guards.
   */
  readonly [InvalidConvexConfigErrorTypeId] = InvalidConvexConfigErrorTypeId;

  /**
   * Returns `true` when the value is an `InvalidConvexConfigError`.
   */
  static is(u: unknown): u is InvalidConvexConfigError {
    return Predicate.hasProperty(u, InvalidConvexConfigErrorTypeId);
  }
}

const OutputConflictErrorTypeId =
  "~@confect/cli/CodegenError/OutputConflictError";

export class OutputConflictError extends Schema.TaggedError<OutputConflictError>()(
  "OutputConflictError",
  { path: Schema.String },
) {
  readonly [OutputConflictErrorTypeId] = OutputConflictErrorTypeId;

  static is(u: unknown): u is OutputConflictError {
    return Predicate.hasProperty(u, OutputConflictErrorTypeId);
  }
}

export const CodegenError = Schema.Union([
  SnapshotError,
  BuildError,
  PathInUseError,
  MissingImplFileError,
  MissingSpecFileError,
  SpecMissingDefaultGroupSpecError,
  SpecImportsServerError,
  InvalidMiddlewareAttachmentError,
  InvalidContextReuseError,
  ImplMissingSpecImportError,
  ImplMissingDefaultLayerError,
  ImplNotFinalizedError,
  ImplMissingFunctionsError,
  ImplUnknownFunctionError,
  ImplMissingMiddlewareError,
  ParentChildNameCollisionError,
  InvalidTableDefaultExportError,
  InvalidTableFilenameError,
  DuplicateTableNameError,
  LegacySchemaFileError,
  ConflictingDocNameError,
  InvalidConvexConfigError,
  OutputConflictError,
]);
export type CodegenError = typeof CodegenError.Type;

export const isCodegenError = (error: unknown): error is CodegenError => {
  if (isBuildError(error)) {
    return true;
  }
  return Schema.is(CodegenError)(error);
};

// --- Per-variant rendering ---

const cross = Ansi.red("✘");

const stemFromSpecPath = (specPath: string): string => {
  const lastSep = Math.max(
    Option.getOrElse(String.lastIndexOf("/")(specPath), () => -1),
    Option.getOrElse(String.lastIndexOf("\\")(specPath), () => -1),
  );
  const basename = lastSep < 0 ? specPath : String.slice(lastSep + 1)(specPath);
  return String.endsWith(".spec.ts")(basename)
    ? String.slice(0, -".spec.ts".length)(basename)
    : basename;
};

const singleLine = (...parts: ReadonlyArray<string>): string =>
  `${cross} ${Array.join(parts, "")}`;

const renderMissingImplFileError = (error: MissingImplFileError): string =>
  singleLine(
    "Spec ",
    formatPath(error.specPath),
    " has no sibling impl; create ",
    formatPath(error.expectedImplPath),
    " and default-export a GroupImpl layer from it.",
  );

const renderMissingSpecFileError = (error: MissingSpecFileError): string =>
  singleLine(
    "Impl ",
    formatPath(error.implPath),
    " has no sibling spec; create ",
    formatPath(error.expectedSpecPath),
    " and default-export a GroupSpec from it, or remove the impl.",
  );

const renderSpecMissingDefaultGroupSpecError = (
  error: SpecMissingDefaultGroupSpecError,
): string =>
  singleLine(
    "Spec ",
    formatPath(error.specPath),
    " must default-export a GroupSpec; build it with GroupSpec.make() or GroupSpec.makeNode().",
  );

const renderSpecImportsServerError = (
  error: SpecImportsServerError,
): string => {
  const importers = Array.join(error.importerPaths, ", ");
  return singleLine(
    "Spec ",
    formatPath(error.specPath),
    ` reaches a module that imports \`@confect/server\`: ${importers}. Spec modules are bundled into your client, so anything they import ships to the browser—move the server logic into a \`*.impl.ts\` module, or use \`import type\` if you only need the types.`,
  );
};

const renderImplMissingSpecImportError = (
  error: ImplMissingSpecImportError,
): string => {
  const stem = stemFromSpecPath(error.expectedSpecPath);
  return singleLine(
    "Impl ",
    formatPath(error.implPath),
    ` does not use its sibling spec at runtime; import it with \`import ${stem}Spec from "./${stem}.spec"\` and pass it to FunctionImpl.make/GroupImpl.make. The build drops an import that no value refers to, such as one used only as a type or shadowed by a declaration of the same name.`,
  );
};

const renderImplMissingDefaultLayerError = (
  error: ImplMissingDefaultLayerError,
): string =>
  singleLine(
    "Impl ",
    formatPath(error.implPath),
    " must default-export a GroupImpl layer; wrap your handlers with `GroupImpl.make(groupSpec).pipe(Layer.provide(...))` and `export default` it.",
  );

const renderImplNotFinalizedError = (error: ImplNotFinalizedError): string =>
  singleLine(
    "Impl ",
    formatPath(error.implPath),
    " is not finalized; append `GroupImpl.finalize` to the end of the pipeline (e.g. `GroupImpl.make(groupSpec).pipe(Layer.provide(...), GroupImpl.finalize)`).",
  );

const renderImplMissingFunctionsError = (
  error: ImplMissingFunctionsError,
): string => {
  const names = Array.join(error.missingFunctionNames, ", ");
  return singleLine(
    "Impl ",
    formatPath(error.implPath),
    ` does not implement every function declared by group \`${error.groupPath}\`; missing: ${names}. Add a \`FunctionImpl.make\` for each missing function and provide it to the group layer.`,
  );
};

const renderImplUnknownFunctionError = (
  error: ImplUnknownFunctionError,
): string => {
  const declared = Array.isReadonlyArrayNonEmpty(error.specFunctionNames)
    ? `it declares: ${Array.join(error.specFunctionNames, ", ")}`
    : "it declares no functions";
  return singleLine(
    "Impl ",
    formatPath(error.implPath),
    ` implements functions that group \`${error.groupPath}\` does not declare: ${Array.join(error.functionNames, ", ")}; ${declared}. Rename or remove their \`FunctionImpl.make\` calls to match the spec.`,
  );
};

const renderImplMissingMiddlewareError = (
  error: ImplMissingMiddlewareError,
): string => {
  const keys = Array.join(error.missingMiddlewareKeys, ", ");
  return singleLine(
    "Impl ",
    formatPath(error.implPath),
    ` does not implement every middleware attached to group \`${error.groupPath}\`; missing: ${keys}. Provide a \`MiddlewareImpl.make\` (or \`makeByFunctionType\`/\`provides\`) layer for each missing middleware to the group layer.`,
  );
};

const renderInvalidTableDefaultExportError = (
  error: InvalidTableDefaultExportError,
): string =>
  singleLine(
    "Table ",
    formatPath(error.tablePath),
    " must default-export a Table (e.g. `export default Table.make({ ... })`); convert any named export to a default export.",
  );

const renderInvalidTableFilenameError = (
  error: InvalidTableFilenameError,
): string =>
  singleLine(
    "Table ",
    formatPath(error.tablePath),
    ` has an invalid filename: ${error.reason} Convex table names must start with a letter and contain only letters, numbers, and underscores; leading underscores are reserved for system tables.`,
  );

const renderDuplicateTableNameError = (
  error: DuplicateTableNameError,
): string => {
  const conflicts = Array.join(
    Array.map(
      error.collisions,
      ({ tableName, tablePaths }) =>
        `\`${tableName}\` (${Array.join(tablePaths, ", ")})`,
    ),
    "; ",
  );
  return singleLine(
    `Multiple files under \`confect/tables/\` resolve to the same table name. Table names are derived from filenames, so each must be unique across the directory (including subdirectories); rename or remove all but one. Conflicts: ${conflicts}.`,
  );
};

const renderConflictingDocNameError = (
  error: ConflictingDocNameError,
): string => {
  const conflicts = pipe(
    error.collisions,
    Array.map(
      ({ docName, tableNames }) =>
        `\`${docName}\` (${Array.join(tableNames, ", ")})`,
    ),
    Array.join("; "),
  );
  return singleLine(
    `Multiple tables fold to the same generated document type name. Table names are converted to PascalCase (so \`user_profiles\` and \`userProfiles\` both become \`UserProfilesDoc\`); rename all but one of each colliding group. Conflicts: ${conflicts}.`,
  );
};

const renderInvalidConvexConfigError = (
  error: InvalidConvexConfigError,
): string =>
  singleLine(
    "Convex config ",
    formatPath(error.configPath),
    ` could not be evaluated: ${error.reason}`,
  );

const renderLegacySchemaFileError = (error: LegacySchemaFileError): string =>
  singleLine(
    "Found a legacy ",
    formatPath(error.schemaPath),
    ". Delete it: tables in `confect/tables/*.ts` are now the single source of truth, and the runtime schema is generated as `confect/_generated/schema.ts`.",
  );

const renderParentChildNameCollisionError = (
  error: ParentChildNameCollisionError,
): string =>
  singleLine(
    "Spec ",
    formatPath(error.parentSpecPath),
    ` declares a ${error.collisionKind} \`${error.collisionName}\` whose name collides with the sibling subdirectory spec `,
    formatPath(error.childSpecPath),
    `. Rename one of them so the assembled spec has a unique key at this path.`,
  );

/**
 * Render any {@link CodegenError} into a styled, ready-to-print string.
 * Single-error variants render to a one-line `✘`-prefixed message;
 * `BundleFailedError` (the only multi-error variant) renders to a header plus
 * an esbuild diagnostic block.
 */
export const renderCodegenError = Match.typeTags<CodegenError, string>()({
  OutputConflictError: ({ path }) =>
    singleLine(
      "Refusing to overwrite ",
      formatPath(path),
      ": this path is not owned by Confect.",
    ),
  BundleFailedError: renderBuildError,
  ImportFailedError: renderBuildError,
  PathInUseError: ({ path }) =>
    singleLine(
      "Could not remove ",
      formatPath(path),
      " because another program is still using it. Close that program, or remove the file yourself, and try again.",
    ),
  SnapshotError: ({ reason, relativePath, pathSegments }) =>
    singleLine(
      `Invalid generation metadata (${reason})`,
      relativePath === "" ? "" : ` for ${relativePath}`,
      pathSegments.length === 0 ? "." : ` at ${Array.join(pathSegments, "/")}.`,
    ),
  MissingImplFileError: renderMissingImplFileError,
  MissingSpecFileError: renderMissingSpecFileError,
  SpecMissingDefaultGroupSpecError: renderSpecMissingDefaultGroupSpecError,
  SpecImportsServerError: renderSpecImportsServerError,
  InvalidMiddlewareAttachmentError: ({ specPath, message }) =>
    singleLine("Spec ", formatPath(specPath), `: ${message}`),
  ImplMissingSpecImportError: renderImplMissingSpecImportError,
  InvalidContextReuseError: ({ specPath, groupPath, reason }) =>
    singleLine(
      "Spec ",
      formatPath(specPath),
      `, group ${groupPath}: `,
      Match.value(reason).pipe(
        Match.literalsExhaustive({
          InvalidOption: () => "experimental_reuseContext must be a boolean.",
          NodeRuntime: () =>
            "experimental_reuseContext is only supported for Convex-runtime groups.",
          ReservedFunctionName: () =>
            "Rename the function experimental_reuseContext before enabling context reuse; its name conflicts with Convex's module flag.",
        }),
      ),
    ),
  ImplMissingDefaultLayerError: renderImplMissingDefaultLayerError,
  ImplNotFinalizedError: renderImplNotFinalizedError,
  ImplMissingFunctionsError: renderImplMissingFunctionsError,
  ImplUnknownFunctionError: renderImplUnknownFunctionError,
  ImplMissingMiddlewareError: renderImplMissingMiddlewareError,
  ParentChildNameCollisionError: renderParentChildNameCollisionError,
  InvalidTableDefaultExportError: renderInvalidTableDefaultExportError,
  InvalidTableFilenameError: renderInvalidTableFilenameError,
  DuplicateTableNameError: renderDuplicateTableNameError,
  LegacySchemaFileError: renderLegacySchemaFileError,
  ConflictingDocNameError: renderConflictingDocNameError,
  InvalidConvexConfigError: renderInvalidConvexConfigError,
});
