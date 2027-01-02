import * as Formatter from "effect/Formatter";
import { Assert, Test } from "effect/testing";
import * as CodegenError from "@confect/cli/CodegenError";
import * as RuntimeMarker from "./RuntimeMarker";
import {
  isCodegenError,
  renderCodegenError,
  ImplMissingSpecImportError,
  ImplUnknownFunctionError,
  InvalidContextReuseError,
} from "@confect/cli/CodegenError";
import * as Ansi from "@confect/cli/Ansi";
import { PathInUseError } from "@confect/cli/PathInUseError";
import { SnapshotError } from "@confect/cli/SnapshotError";

export default Test.root("CodegenError")(function* () {
  yield* Test.fn("suggests a sibling spec import named after the group")(() => {
    const error = ImplMissingSpecImportError.make({
      implPath: "nested/notes.impl.ts",
      expectedSpecPath: "nested/notes.spec.ts",
    });
    Assert.includes(
      renderCodegenError(error),
      'import notesSpec from "./notes.spec"',
    );
  });

  yield* Test.fn(
    "says an impl does not use its sibling spec at runtime and why an import may not count",
  )(() => {
    const error = ImplMissingSpecImportError.make({
      implPath: "nested/notes.impl.ts",
      expectedSpecPath: "nested/notes.spec.ts",
    });
    Assert.strictEquals(
      renderCodegenError(error),
      `${Ansi.red("✘")} Impl ${Ansi.blackBright("nested/")}notes.impl.ts does not use its sibling spec at runtime; import it with \`import notesSpec from "./notes.spec"\` and pass it to FunctionImpl.make/GroupImpl.make. The build drops an import that no value refers to, such as one used only as a type or shadowed by a declaration of the same name.`,
    );
  });

  for (const [specFunctionNames, declared] of [
    [["listAll", "remove"], "it declares: listAll, remove"],
    [[], "it declares no functions"],
  ] as const) {
    yield* Test.fn(
      `names the impl, group, and every function an impl implements but its spec lacks (${Formatter.format(specFunctionNames)})`,
    )(() => {
      const error = ImplUnknownFunctionError.make({
        implPath: "nested/notes.impl.ts",
        groupPath: "nested.notes",
        functionNames: ["list", "remove"],
        specFunctionNames,
      });
      Assert.strictEquals(isCodegenError(error), true);
      Assert.strictEquals(
        renderCodegenError(error),
        `${Ansi.red("✘")} Impl ${Ansi.blackBright("nested/")}notes.impl.ts implements functions that group \`nested.notes\` does not declare: list, remove; ${declared}. Rename or remove their \`FunctionImpl.make\` calls to match the spec.`,
      );
    });
  }

  for (const [reason, message] of [
    ["InvalidOption", "must be a boolean"],
    ["NodeRuntime", "only supported for Convex-runtime groups"],
    ["ReservedFunctionName", "Rename the function experimental_reuseContext"],
  ] as const) {
    yield* Test.fn(`renders context reuse validation: ${reason}`)(() => {
      const error = InvalidContextReuseError.make({
        specPath: "notes.spec.ts",
        groupPath: "notes",
        reason,
      });
      Assert.strictEquals(isCodegenError(error), true);
      Assert.includes(renderCodegenError(error), message);
      Assert.includes(renderCodegenError(error), "notes");
    });
  }

  yield* Test.fn(
    "recognizes and renders structured snapshot failures without dumping their cause",
  )(() => {
    const error = SnapshotError.make({
      reason: "NoncanonicalPath",
      relativePath: "notes.spec.ts",
      pathSegments: ["other"],
      cause: { detail: "unrendered-cause" },
    });
    Assert.strictEquals(isCodegenError(error), true);
    const rendered = renderCodegenError(error);
    Assert.includes(
      rendered,
      "Invalid generation metadata (NoncanonicalPath) for notes.spec.ts at other.",
    );
    Assert.notIncludes(rendered, "unrendered-cause");
  });

  yield* Test.fn(
    "renders malformed snapshot input without inventing a source location",
  )(() => {
    const error = SnapshotError.make({
      reason: "InvalidShape",
      relativePath: "",
      pathSegments: [],
    });
    const rendered = renderCodegenError(error);
    Assert.includes(rendered, "Invalid generation metadata (InvalidShape).");
    Assert.notIncludes(rendered, " for ");
    Assert.notIncludes(rendered, " at ");
  });

  yield* Test.fn("tells the user which path another program kept in use")(
    () => {
      const rendered = renderCodegenError(
        PathInUseError.make({
          path: "confect/_generated/tables/notes.ts",
          cause: "EBUSY",
        }),
      );
      Assert.includes(rendered, "Could not remove ");
      Assert.includes(rendered, "notes.ts");
      Assert.includes(
        rendered,
        " because another program is still using it. Close that program, or remove the file yourself, and try again.",
      );
    },
  );

  yield* Test.test(
    "recognizes its errors by their runtime markers across module copies",
  )(function* () {
    const copy =
      yield* RuntimeMarker.reimport<typeof CodegenError>("CodegenError");
    yield* RuntimeMarker.verify({
      original: CodegenError.MissingImplFileError,
      copy: copy.MissingImplFileError,
      typeId: "~@confect/cli/CodegenError/MissingImplFileError",
      fields: {
        specPath: "notes.spec.ts",
        expectedImplPath: "notes.impl.ts",
      },
      wire: {
        _tag: "MissingImplFileError",
        specPath: "notes.spec.ts",
        expectedImplPath: "notes.impl.ts",
      },
    });
    yield* RuntimeMarker.verify({
      original: CodegenError.MissingSpecFileError,
      copy: copy.MissingSpecFileError,
      typeId: "~@confect/cli/CodegenError/MissingSpecFileError",
      fields: {
        implPath: "notes.impl.ts",
        expectedSpecPath: "notes.spec.ts",
      },
      wire: {
        _tag: "MissingSpecFileError",
        implPath: "notes.impl.ts",
        expectedSpecPath: "notes.spec.ts",
      },
    });
    yield* RuntimeMarker.verify({
      original: CodegenError.SpecMissingDefaultGroupSpecError,
      copy: copy.SpecMissingDefaultGroupSpecError,
      typeId: "~@confect/cli/CodegenError/SpecMissingDefaultGroupSpecError",
      fields: { specPath: "notes.spec.ts" },
      wire: {
        _tag: "SpecMissingDefaultGroupSpecError",
        specPath: "notes.spec.ts",
      },
    });
    yield* RuntimeMarker.verify({
      original: CodegenError.SpecImportsServerError,
      copy: copy.SpecImportsServerError,
      typeId: "~@confect/cli/CodegenError/SpecImportsServerError",
      fields: { specPath: "notes.spec.ts", importerPaths: ["helpers.ts"] },
      wire: {
        _tag: "SpecImportsServerError",
        specPath: "notes.spec.ts",
        importerPaths: ["helpers.ts"],
      },
    });
    yield* RuntimeMarker.verify({
      original: CodegenError.InvalidMiddlewareAttachmentError,
      copy: copy.InvalidMiddlewareAttachmentError,
      typeId: "~@confect/cli/CodegenError/InvalidMiddlewareAttachmentError",
      fields: { specPath: "notes.spec.ts", message: "invalid options" },
      wire: {
        _tag: "InvalidMiddlewareAttachmentError",
        specPath: "notes.spec.ts",
        message: "invalid options",
      },
    });
    yield* RuntimeMarker.verify({
      original: CodegenError.InvalidContextReuseError,
      copy: copy.InvalidContextReuseError,
      typeId: "~@confect/cli/CodegenError/InvalidContextReuseError",
      fields: {
        specPath: "notes.spec.ts",
        groupPath: "notes",
        reason: "NodeRuntime",
      },
      wire: {
        _tag: "InvalidContextReuseError",
        specPath: "notes.spec.ts",
        groupPath: "notes",
        reason: "NodeRuntime",
      },
    });
    yield* RuntimeMarker.verify({
      original: CodegenError.ImplMissingSpecImportError,
      copy: copy.ImplMissingSpecImportError,
      typeId: "~@confect/cli/CodegenError/ImplMissingSpecImportError",
      fields: {
        implPath: "notes.impl.ts",
        expectedSpecPath: "notes.spec.ts",
      },
      wire: {
        _tag: "ImplMissingSpecImportError",
        implPath: "notes.impl.ts",
        expectedSpecPath: "notes.spec.ts",
      },
    });
    yield* RuntimeMarker.verify({
      original: CodegenError.ImplMissingDefaultLayerError,
      copy: copy.ImplMissingDefaultLayerError,
      typeId: "~@confect/cli/CodegenError/ImplMissingDefaultLayerError",
      fields: { implPath: "notes.impl.ts" },
      wire: {
        _tag: "ImplMissingDefaultLayerError",
        implPath: "notes.impl.ts",
      },
    });
    yield* RuntimeMarker.verify({
      original: CodegenError.ImplNotFinalizedError,
      copy: copy.ImplNotFinalizedError,
      typeId: "~@confect/cli/CodegenError/ImplNotFinalizedError",
      fields: { implPath: "notes.impl.ts" },
      wire: { _tag: "ImplNotFinalizedError", implPath: "notes.impl.ts" },
    });
    yield* RuntimeMarker.verify({
      original: CodegenError.ImplMissingFunctionsError,
      copy: copy.ImplMissingFunctionsError,
      typeId: "~@confect/cli/CodegenError/ImplMissingFunctionsError",
      fields: {
        implPath: "notes.impl.ts",
        groupPath: "notes",
        missingFunctionNames: ["list"],
      },
      wire: {
        _tag: "ImplMissingFunctionsError",
        implPath: "notes.impl.ts",
        groupPath: "notes",
        missingFunctionNames: ["list"],
      },
    });
    yield* RuntimeMarker.verify({
      original: CodegenError.ImplUnknownFunctionError,
      copy: copy.ImplUnknownFunctionError,
      typeId: "~@confect/cli/CodegenError/ImplUnknownFunctionError",
      fields: {
        implPath: "notes.impl.ts",
        groupPath: "notes",
        functionNames: ["list"],
        specFunctionNames: ["listAll"],
      },
      wire: {
        _tag: "ImplUnknownFunctionError",
        implPath: "notes.impl.ts",
        groupPath: "notes",
        functionNames: ["list"],
        specFunctionNames: ["listAll"],
      },
    });
    yield* RuntimeMarker.verify({
      original: CodegenError.ImplMissingMiddlewareError,
      copy: copy.ImplMissingMiddlewareError,
      typeId: "~@confect/cli/CodegenError/ImplMissingMiddlewareError",
      fields: {
        implPath: "notes.impl.ts",
        groupPath: "notes",
        missingMiddlewareKeys: ["RequireViewer"],
      },
      wire: {
        _tag: "ImplMissingMiddlewareError",
        implPath: "notes.impl.ts",
        groupPath: "notes",
        missingMiddlewareKeys: ["RequireViewer"],
      },
    });
    yield* RuntimeMarker.verify({
      original: CodegenError.ParentChildNameCollisionError,
      copy: copy.ParentChildNameCollisionError,
      typeId: "~@confect/cli/CodegenError/ParentChildNameCollisionError",
      fields: {
        parentSpecPath: "notes.spec.ts",
        childSpecPath: "notes/list.spec.ts",
        collisionName: "list",
        collisionKind: "function",
      },
      wire: {
        _tag: "ParentChildNameCollisionError",
        parentSpecPath: "notes.spec.ts",
        childSpecPath: "notes/list.spec.ts",
        collisionName: "list",
        collisionKind: "function",
      },
    });
    yield* RuntimeMarker.verify({
      original: CodegenError.InvalidTableDefaultExportError,
      copy: copy.InvalidTableDefaultExportError,
      typeId: "~@confect/cli/CodegenError/InvalidTableDefaultExportError",
      fields: { tablePath: "tables/notes.ts" },
      wire: {
        _tag: "InvalidTableDefaultExportError",
        tablePath: "tables/notes.ts",
      },
    });
    yield* RuntimeMarker.verify({
      original: CodegenError.InvalidTableFilenameError,
      copy: copy.InvalidTableFilenameError,
      typeId: "~@confect/cli/CodegenError/InvalidTableFilenameError",
      fields: {
        tablePath: "tables/1notes.ts",
        reason: "must start with a letter",
      },
      wire: {
        _tag: "InvalidTableFilenameError",
        tablePath: "tables/1notes.ts",
        reason: "must start with a letter",
      },
    });
    yield* RuntimeMarker.verify({
      original: CodegenError.DuplicateTableNameError,
      copy: copy.DuplicateTableNameError,
      typeId: "~@confect/cli/CodegenError/DuplicateTableNameError",
      fields: {
        collisions: [
          {
            tableName: "notes",
            tablePaths: ["tables/notes.ts", "tables/Notes.ts"],
          },
        ],
      },
      wire: {
        _tag: "DuplicateTableNameError",
        collisions: [
          {
            tableName: "notes",
            tablePaths: ["tables/notes.ts", "tables/Notes.ts"],
          },
        ],
      },
    });
    yield* RuntimeMarker.verify({
      original: CodegenError.LegacySchemaFileError,
      copy: copy.LegacySchemaFileError,
      typeId: "~@confect/cli/CodegenError/LegacySchemaFileError",
      fields: { schemaPath: "schema.ts" },
      wire: { _tag: "LegacySchemaFileError", schemaPath: "schema.ts" },
    });
    yield* RuntimeMarker.verify({
      original: CodegenError.ConflictingDocNameError,
      copy: copy.ConflictingDocNameError,
      typeId: "~@confect/cli/CodegenError/ConflictingDocNameError",
      fields: {
        collisions: [{ docName: "Note", tableNames: ["note", "notes"] }],
      },
      wire: {
        _tag: "ConflictingDocNameError",
        collisions: [{ docName: "Note", tableNames: ["note", "notes"] }],
      },
    });
    yield* RuntimeMarker.verify({
      original: CodegenError.InvalidConvexConfigError,
      copy: copy.InvalidConvexConfigError,
      typeId: "~@confect/cli/CodegenError/InvalidConvexConfigError",
      fields: {
        configPath: "convex.config.ts",
        reason: "missing default export",
      },
      wire: {
        _tag: "InvalidConvexConfigError",
        configPath: "convex.config.ts",
        reason: "missing default export",
      },
    });
  });
});
