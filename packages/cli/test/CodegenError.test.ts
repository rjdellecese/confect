import * as CodegenError from "@confect/cli/CodegenError";
import * as RuntimeMarker from "./RuntimeMarker";
import { expect, it } from "@effect/vitest";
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
import * as Effect from "effect/Effect";

it("suggests a sibling spec import named after the group", () => {
  const error = ImplMissingSpecImportError.make({
    implPath: "nested/notes.impl.ts",
    expectedSpecPath: "nested/notes.spec.ts",
  });
  expect(renderCodegenError(error)).toContain(
    'import notesSpec from "./notes.spec"',
  );
});

it("says an impl does not use its sibling spec at runtime and why an import may not count", () => {
  const error = ImplMissingSpecImportError.make({
    implPath: "nested/notes.impl.ts",
    expectedSpecPath: "nested/notes.spec.ts",
  });
  expect(renderCodegenError(error)).toBe(
    `${Ansi.red("✘")} Impl ${Ansi.blackBright("nested/")}notes.impl.ts does not use its sibling spec at runtime; import it with \`import notesSpec from "./notes.spec"\` and pass it to FunctionImpl.make/GroupImpl.make. The build drops an import that no value refers to, such as one used only as a type or shadowed by a declaration of the same name.`,
  );
});

it.each([
  [["listAll", "remove"], "it declares: listAll, remove"],
  [[], "it declares no functions"],
] as const)(
  "names the impl, group, and every function an impl implements but its spec lacks (%j)",
  (specFunctionNames, declared) => {
    const error = ImplUnknownFunctionError.make({
      implPath: "nested/notes.impl.ts",
      groupPath: "nested.notes",
      functionNames: ["list", "remove"],
      specFunctionNames,
    });
    expect(isCodegenError(error)).toBe(true);
    expect(renderCodegenError(error)).toBe(
      `${Ansi.red("✘")} Impl ${Ansi.blackBright("nested/")}notes.impl.ts implements functions that group \`nested.notes\` does not declare: list, remove; ${declared}. Rename or remove their \`FunctionImpl.make\` calls to match the spec.`,
    );
  },
);

it.each([
  ["InvalidOption", "must be a boolean"],
  ["NodeRuntime", "only supported for Convex-runtime groups"],
  ["ReservedFunctionName", "Rename the function experimental_reuseContext"],
] as const)("renders context reuse validation: %s", (reason, message) => {
  const error = InvalidContextReuseError.make({
    specPath: "notes.spec.ts",
    groupPath: "notes",
    reason,
  });
  expect(isCodegenError(error)).toBe(true);
  expect(renderCodegenError(error)).toContain(message);
  expect(renderCodegenError(error)).toContain("notes");
});

it("recognizes and renders structured snapshot failures without dumping their cause", () => {
  const error = SnapshotError.make({
    reason: "NoncanonicalPath",
    relativePath: "notes.spec.ts",
    pathSegments: ["other"],
    cause: { detail: "unrendered-cause" },
  });
  expect(isCodegenError(error)).toBe(true);
  const rendered = renderCodegenError(error);
  expect(rendered).toContain(
    "Invalid generation metadata (NoncanonicalPath) for notes.spec.ts at other.",
  );
  expect(rendered).not.toContain("unrendered-cause");
});

it("renders malformed snapshot input without inventing a source location", () => {
  const error = SnapshotError.make({
    reason: "InvalidShape",
    relativePath: "",
    pathSegments: [],
  });
  const rendered = renderCodegenError(error);
  expect(rendered).toContain("Invalid generation metadata (InvalidShape).");
  expect(rendered).not.toContain(" for ");
  expect(rendered).not.toContain(" at ");
});

it("tells the user which path another program kept in use", () => {
  const rendered = renderCodegenError(
    PathInUseError.make({
      path: "confect/_generated/tables/notes.ts",
      cause: "EBUSY",
    }),
  );
  expect(rendered).toContain("Could not remove ");
  expect(rendered).toContain("notes.ts");
  expect(rendered).toContain(
    " because another program is still using it. Close that program, or remove the file yourself, and try again.",
  );
});

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/cli/CodegenError"),
      );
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
    }),
);
