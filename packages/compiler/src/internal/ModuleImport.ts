import * as Parser from "@babel/parser";
import * as Array from "effect/Array";
import * as HashSet from "effect/HashSet";
import * as Record from "effect/Record";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Overlay from "./Overlay";

const location = {
  importerFilePath: Schema.String,
  line: Schema.Int,
  column: Schema.Int,
};

const CommonJsErrorTypeId = "~@confect/compiler/ConfectApp/CommonJsError";
/**
 * A local application module uses CommonJS syntax or a CommonJS extension.
 *
 * @category Errors
 */
export class CommonJsError extends Schema.TaggedError<CommonJsError>()(
  "CommonJsError",
  { ...location, syntax: Schema.String },
) {
  readonly [CommonJsErrorTypeId] = CommonJsErrorTypeId;
  static is(value: unknown): value is CommonJsError {
    return Predicate.hasProperty(value, CommonJsErrorTypeId);
  }
  override get message() {
    return `${this.importerFilePath}:${this.line}:${this.column}: ${this.syntax} uses CommonJS. Use ESM import/export in a .ts, .mts, .js or .mjs file.`;
  }
}

const ComputedImportErrorTypeId =
  "~@confect/compiler/ConfectApp/ComputedImportError";
/**
 * The application computes a module path instead of using a literal.
 *
 * @category Errors
 */
export class ComputedImportError extends Schema.TaggedError<ComputedImportError>()(
  "ComputedImportError",
  location,
) {
  readonly [ComputedImportErrorTypeId] = ComputedImportErrorTypeId;
  static is(value: unknown): value is ComputedImportError {
    return Predicate.hasProperty(value, ComputedImportErrorTypeId);
  }
  override get message() {
    return `${this.importerFilePath}:${this.line}:${this.column}: Computed import() paths are not supported. Use a static import or choose between literal import("./file") calls inside a handler.`;
  }
}

const StaticImportRequiredErrorTypeId =
  "~@confect/compiler/ConfectApp/StaticImportRequiredError";
/**
 * A dynamic import appears where a static value import is required.
 *
 * @category Errors
 */
export class StaticImportRequiredError extends Schema.TaggedError<StaticImportRequiredError>()(
  "StaticImportRequiredError",
  { ...location, moduleSpecifier: Schema.String },
) {
  readonly [StaticImportRequiredErrorTypeId] = StaticImportRequiredErrorTypeId;
  static is(value: unknown): value is StaticImportRequiredError {
    return Predicate.hasProperty(value, StaticImportRequiredErrorTypeId);
  }
  override get message() {
    return `${this.importerFilePath}:${this.line}:${this.column}: Use a static value import for ${this.moduleSpecifier}. Reserve literal import() for lazy handler code, not declarations or Confect helpers.`;
  }
}

const HelperPathErrorTypeId = "~@confect/compiler/ConfectApp/HelperPathError";
/**
 * A generated helper was addressed through an alias or package boundary.
 *
 * @category Errors
 */
export class HelperPathError extends Schema.TaggedError<HelperPathError>()(
  "HelperPathError",
  {
    ...location,
    moduleSpecifier: Schema.String,
    helperFilePath: Schema.String,
  },
) {
  readonly [HelperPathErrorTypeId] = HelperPathErrorTypeId;
  static is(value: unknown): value is HelperPathError {
    return Predicate.hasProperty(value, HelperPathErrorTypeId);
  }
  override get message() {
    return `${this.importerFilePath}:${this.line}:${this.column}: Import ${this.helperFilePath} directly by relative path at the use site. Do not expose ${this.moduleSpecifier} through aliases, packages or re-exports.`;
  }
}

const PackageBoundaryErrorTypeId =
  "~@confect/compiler/ConfectApp/PackageBoundaryError";
/**
 * An application path crosses package scopes or a workspace dependency doesn't
 * expose runnable ESM through its package exports.
 *
 * @category Errors
 */
export class PackageBoundaryError extends Schema.TaggedError<PackageBoundaryError>()(
  "PackageBoundaryError",
  {
    ...location,
    moduleSpecifier: Schema.String,
    absoluteFilePath: Schema.String,
  },
) {
  readonly [PackageBoundaryErrorTypeId] = PackageBoundaryErrorTypeId;
  static is(value: unknown): value is PackageBoundaryError {
    return Predicate.hasProperty(value, PackageBoundaryErrorTypeId);
  }
  override get message() {
    return `${this.importerFilePath}:${this.line}:${this.column}: ${this.moduleSpecifier} reaches ${this.absoluteFilePath} across a package boundary. Keep app sources in one "type": "module" package. Import other workspace packages by name through "exports" pointing to built ESM (.js or .mjs).`;
  }
}

/**
 * @internal
 */
export const Violation = Schema.Union([
  CommonJsError,
  ComputedImportError,
  StaticImportRequiredError,
  HelperPathError,
  PackageBoundaryError,
]);

/**
 * @internal
 */
export type Violation = typeof Violation.Type;

type Statement = ReturnType<typeof Parser.parse>["program"]["body"][number];

const emittedBindingNames = (sourceText: string, absoluteFilePath: string) => {
  const code = Overlay.transformTypeScript(sourceText, absoluteFilePath, {
    verbatimModuleSyntax: false,
    sourceMap: false,
  });
  const { body } = Parser.parse(code, { sourceType: "module" }).program;
  return HashSet.fromIterable(
    Array.flatMap(body, (statement) =>
      statement.type === "ImportDeclaration"
        ? Array.map(statement.specifiers, ({ local }) => local.name)
        : [],
    ),
  );
};

const namespaceAliases = (
  statement: Statement,
): {
  readonly emitsValue: boolean;
  readonly aliasOffsets: ReadonlyArray<number>;
} => {
  if (
    statement.type === "ExportNamedDeclaration" &&
    !Predicate.isNullish(statement.declaration)
  ) {
    return namespaceAliases(statement.declaration);
  }
  if (
    ("declare" in statement && statement.declare === true) ||
    statement.type === "TSInterfaceDeclaration" ||
    statement.type === "TSTypeAliasDeclaration" ||
    statement.type === "TSDeclareFunction"
  ) {
    return { emitsValue: false, aliasOffsets: [] };
  }
  if (statement.type === "TSImportEqualsDeclaration") {
    return {
      emitsValue: statement.isExport,
      aliasOffsets:
        !statement.isExport &&
        statement.moduleReference.type !== "TSExternalModuleReference" &&
        !Predicate.isNullish(statement.start)
          ? [statement.start]
          : [],
    };
  }
  if (statement.type !== "TSModuleDeclaration") {
    return { emitsValue: true, aliasOffsets: [] };
  }
  if (statement.body.type === "TSModuleDeclaration") {
    return namespaceAliases(statement.body);
  }
  const declarations = Array.map(statement.body.body, namespaceAliases);
  const emitsValue = Array.some(
    declarations,
    (declaration) => declaration.emitsValue,
  );
  return {
    emitsValue,
    aliasOffsets: emitsValue
      ? Array.flatMap(declarations, (declaration) => declaration.aliasOffsets)
      : [],
  };
};

const bundleBindingNames = (
  body: ReadonlyArray<Statement>,
  sourceText: string,
  absoluteFilePath: string,
  emitted: HashSet.HashSet<string>,
) => {
  const aliasOffsets = Array.flatMap(
    body,
    (statement) => namespaceAliases(statement).aliasOffsets,
  );
  if (aliasOffsets.length === 0) {
    return emitted;
  }
  const aliasesAsValues = Array.reduceRight(
    aliasOffsets,
    sourceText,
    (text, offset) =>
      String.slice(text, 0, offset) +
      "const " +
      String.slice(text, offset + "import".length),
  );
  return HashSet.union(
    emitted,
    emittedBindingNames(aliasesAsValues, absoluteFilePath),
  );
};

const isValueBinding = (
  specifier: Extract<
    Statement,
    { type: "ImportDeclaration" }
  >["specifiers"][number],
) => specifier.type !== "ImportSpecifier" || specifier.importKind !== "type";

const staticImport = (statement: Statement) => {
  if (statement.type === "ImportDeclaration") {
    if (statement.importKind === "type") {
      return undefined;
    }
    if (Array.some(statement.specifiers, isValueBinding)) {
      return { literal: statement.source, form: "value" as const };
    }
    return statement.specifiers.length === 0
      ? { literal: statement.source, form: "sideEffect" as const }
      : { literal: statement.source, form: "inlineTypeImport" as const };
  }
  if (
    (statement.type === "ExportNamedDeclaration" ||
      statement.type === "ExportAllDeclaration") &&
    statement.exportKind !== "type" &&
    statement.source !== null &&
    statement.source !== undefined
  ) {
    if (
      statement.type === "ExportNamedDeclaration" &&
      statement.specifiers.length > 0 &&
      Array.every(
        statement.specifiers,
        (specifier) =>
          specifier.type === "ExportSpecifier" &&
          specifier.exportKind === "type",
      )
    ) {
      return { literal: statement.source, form: "inlineTypeReexport" as const };
    }
    return { literal: statement.source, form: "reexport" as const };
  }
  return undefined;
};

const isErasedDeclaration = Schema.is(
  Schema.Literals(["TSInterfaceDeclaration", "TSDeclareFunction"]),
);
const hasDefaultExport = (statement: Statement) =>
  (statement.type === "ExportDefaultDeclaration" &&
    !isErasedDeclaration(statement.declaration.type)) ||
  (statement.type === "ExportNamedDeclaration" &&
    statement.exportKind !== "type" &&
    Array.some(
      statement.specifiers,
      (specifier) =>
        (specifier.type === "ExportNamespaceSpecifier" ||
          (specifier.type === "ExportSpecifier" &&
            specifier.exportKind !== "type")) &&
        specifier.exported.type === "Identifier" &&
        specifier.exported.name === "default",
    ));

const importedNames = (statement: Statement): ReadonlyArray<string> => {
  if (statement.type === "ImportDeclaration") {
    return Array.flatMap(statement.specifiers, (specifier) => {
      if (specifier.type === "ImportDefaultSpecifier") {
        return ["default"];
      }
      if (
        specifier.type !== "ImportSpecifier" ||
        specifier.importKind === "type"
      ) {
        return [];
      }
      return [
        specifier.imported.type === "Identifier"
          ? specifier.imported.name
          : specifier.imported.value,
      ];
    });
  }
  if (statement.type === "ExportNamedDeclaration") {
    return Array.flatMap(statement.specifiers, (specifier) =>
      specifier.type === "ExportSpecifier" && specifier.exportKind !== "type"
        ? [specifier.local.name]
        : [],
    );
  }
  return [];
};

const exportedBindings = (statement: Statement): ReadonlyArray<string> => {
  if (statement.type === "ExportDefaultDeclaration") {
    return statement.declaration.type === "Identifier"
      ? [statement.declaration.name]
      : [];
  }
  return statement.type === "ExportNamedDeclaration" &&
    statement.exportKind !== "type" &&
    Predicate.isNullish(statement.source)
    ? importedNames(statement)
    : [];
};

const helperExportNames = (statement: Statement): ReadonlyArray<string> => {
  if (hasDefaultExport(statement)) {
    return ["default"];
  }
  if (
    statement.type !== "ExportNamedDeclaration" ||
    statement.exportKind === "type"
  ) {
    return [];
  }
  if (statement.declaration?.type === "VariableDeclaration") {
    return Array.flatMap(statement.declaration.declarations, ({ id }) =>
      id.type === "Identifier" ? [id.name] : [],
    );
  }
  return Array.flatMap(statement.specifiers, (specifier) =>
    specifier.exported.type === "Identifier" ? [specifier.exported.name] : [],
  );
};

/**
 * @internal
 */
export type ModuleImport = (
  | {
      readonly kind: "static";
      readonly importedNames: ReadonlyArray<string>;
      readonly form: "value" | "sideEffect" | "reexport" | "bundleOnly";
      readonly forwardsBinding: boolean;
    }
  | { readonly kind: "dynamic"; readonly insideFunction: boolean }
  | { readonly kind: "require" }
) & {
  readonly moduleSpecifier: string;
  readonly line: number;
  readonly column: number;
  readonly start: number;
  readonly end: number;
};

type Expression = Extract<
  Statement,
  { type: "ExpressionStatement" }
>["expression"];
type Syntax = Expression | Statement;

const isSyntax = <Kind extends Syntax["type"]>(
  node: unknown,
  kind: Kind,
): node is Extract<Syntax, { type: Kind }> =>
  Predicate.hasProperty(node, "type") && node.type === kind;

const position = (node: Pick<Statement, "loc">) => ({
  line: node.loc?.start.line ?? 1,
  column: (node.loc?.start.column ?? 0) + 1,
});
const fromLiteral = (
  literal: Extract<Expression, { type: "StringLiteral" }>,
) => ({
  ...position(literal),
  moduleSpecifier: literal.value,
  start: literal.start ?? 0,
  end: literal.end ?? 0,
});

const isModuleExports = (node: unknown) =>
  isSyntax(node, "MemberExpression") &&
  node.object.type === "Identifier" &&
  node.object.name === "module" &&
  (node.computed
    ? node.property.type === "StringLiteral" &&
      node.property.value === "exports"
    : node.property.type === "Identifier" && node.property.name === "exports");

const isExportTarget = (target: unknown) =>
  isModuleExports(target) ||
  (isSyntax(target, "MemberExpression") &&
    (isModuleExports(target.object) ||
      (target.object.type === "Identifier" &&
        target.object.name === "exports")));

const importCalls = (
  node: unknown,
  importerFilePath: string,
  appSource: boolean,
  insideFunction = false,
): ReadonlyArray<ModuleImport | CommonJsError | ComputedImportError> => {
  if (Array.isArray(node)) {
    return Array.flatMap(node, (child) =>
      importCalls(child, importerFilePath, appSource, insideFunction),
    );
  }
  if (!Predicate.hasProperty(node, "type") || typeof node.type !== "string") {
    return [];
  }
  if ("importKind" in node && node.importKind === "type") {
    return [];
  }
  if (
    appSource &&
    (isSyntax(node, "TSExportAssignment") ||
      (isSyntax(node, "TSImportEqualsDeclaration") &&
        node.moduleReference.type === "TSExternalModuleReference") ||
      (isSyntax(node, "AssignmentExpression") && isExportTarget(node.left)))
  ) {
    return [
      CommonJsError.make({
        importerFilePath,
        ...position(node),
        syntax: "CommonJS import or export",
      }),
    ];
  }
  if (isSyntax(node, "CallExpression")) {
    const dynamic = node.callee.type === "Import";
    const requireCall =
      node.callee.type === "Identifier" && node.callee.name === "require";
    if (appSource && requireCall) {
      return [
        CommonJsError.make({
          importerFilePath,
          ...position(node),
          syntax: "require()",
        }),
      ];
    }
    const [target] = node.arguments;
    if ((dynamic || requireCall) && target?.type === "StringLiteral") {
      return [
        {
          ...fromLiteral(target),
          ...(dynamic
            ? { kind: "dynamic" as const, insideFunction }
            : { kind: "require" as const }),
        },
      ];
    }
    if (appSource && dynamic) {
      return [
        ComputedImportError.make({ importerFilePath, ...position(node) }),
      ];
    }
  }
  const childInsideFunction =
    insideFunction ||
    /Function(?:Declaration|Expression)$|Method$/u.test(node.type);
  return Array.flatMap(Record.values(node), (child) =>
    importCalls(child, importerFilePath, appSource, childInsideFunction),
  );
};

/**
 * @internal
 */
export const analyzeSourceText = (
  sourceText: string,
  absoluteFilePath: string,
  appSource: boolean,
  verbatimModuleSyntax: boolean,
) => {
  const { body, directives } = Parser.parse(sourceText, {
    sourceType: appSource ? "module" : "unambiguous",
    allowReturnOutsideFunction: !appSource,
    sourceFilename: absoluteFilePath,
    plugins: ["typescript"],
    attachComment: false,
  }).program;
  const forwarded = Array.flatMap(body, exportedBindings);
  const localTypeScript = appSource && /\.m?ts$/u.test(absoluteFilePath);
  const emittedBindings =
    localTypeScript &&
    Array.some(
      body,
      (statement) =>
        statement.type === "ImportDeclaration" &&
        statement.importKind !== "type" &&
        Array.some(statement.specifiers, isValueBinding),
    )
      ? emittedBindingNames(sourceText, absoluteFilePath)
      : undefined;
  const bundleBindings =
    !verbatimModuleSyntax && emittedBindings !== undefined
      ? bundleBindingNames(body, sourceText, absoluteFilePath, emittedBindings)
      : undefined;
  const hasElidableImports =
    localTypeScript &&
    Array.some(body, (statement) => {
      const edge = staticImport(statement);
      return (
        edge?.form === "inlineTypeImport" ||
        edge?.form === "inlineTypeReexport" ||
        (edge?.form === "value" &&
          statement.type === "ImportDeclaration" &&
          emittedBindings !== undefined &&
          Array.some(
            statement.specifiers,
            (specifier) =>
              isValueBinding(specifier) &&
              !HashSet.has(emittedBindings, specifier.local.name),
          ))
      );
    });
  const imports = Array.flatMap(body, (original) => {
    const calls = importCalls(original, absoluteFilePath, appSource);
    const edge = staticImport(original);
    if (
      edge === undefined ||
      (edge.form === "inlineTypeImport" && !verbatimModuleSyntax)
    ) {
      return calls;
    }
    const statement =
      bundleBindings !== undefined &&
      original.type === "ImportDeclaration" &&
      edge.form === "value"
        ? {
            ...original,
            specifiers: Array.filter(original.specifiers, ({ local }) =>
              HashSet.has(bundleBindings, local.name),
            ),
          }
        : original;
    if (
      statement.type === "ImportDeclaration" &&
      edge.form === "value" &&
      statement.specifiers.length === 0
    ) {
      return calls;
    }
    const bundleOnly =
      edge.form === "value" &&
      bundleBindings !== undefined &&
      emittedBindings !== undefined &&
      statement.type === "ImportDeclaration" &&
      !Array.some(statement.specifiers, ({ local }) =>
        HashSet.has(emittedBindings, local.name),
      );
    const moduleImport: ModuleImport = {
      ...fromLiteral(edge.literal),
      kind: "static",
      form:
        edge.form === "inlineTypeImport" || edge.form === "inlineTypeReexport"
          ? "sideEffect"
          : bundleOnly
            ? "bundleOnly"
            : edge.form,
      importedNames: importedNames(statement),
      forwardsBinding:
        statement.type === "ImportDeclaration" &&
        Array.some(
          statement.specifiers,
          (specifier) =>
            isValueBinding(specifier) &&
            Array.contains(forwarded, specifier.local.name),
        ),
    };
    return [moduleImport, ...calls];
  });
  return {
    imports,
    hasElidableImports,
    usesNode: Array.some(directives, ({ value }) => value.value === "use node"),
    hasDefaultExport: Array.some(body, hasDefaultExport),
    helperExportNames: Array.flatMap(body, helperExportNames),
  };
};
