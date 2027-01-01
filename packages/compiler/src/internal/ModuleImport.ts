import * as Source from "../Source.ts";
import * as Parser from "@babel/parser";
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as Record from "effect/Record";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Overlay from "./Overlay";

const location = {
  importerFilePath: Source.FileSystemPath,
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
  { ...location, moduleSpecifier: Source.ModuleSpecifier },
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
    moduleSpecifier: Source.ModuleSpecifier,
    helperFilePath: Source.FileSystemPath,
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
    moduleSpecifier: Source.ModuleSpecifier,
    absoluteFilePath: Source.FileSystemPath,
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

type NamespaceMember =
  | Statement
  | Extract<Statement, { type: "TSModuleDeclaration" }>["body"];

type NamespaceAliases = {
  readonly emitsValue: boolean;
  readonly aliasOffsets: ReadonlyArray<number>;
};

const isErasedNamespaceMember = (member: NamespaceMember) =>
  ("declare" in member && member.declare === true) ||
  member.type === "TSInterfaceDeclaration" ||
  member.type === "TSTypeAliasDeclaration" ||
  member.type === "TSDeclareFunction";

const namespaceAliases: (member: NamespaceMember) => NamespaceAliases =
  Match.type<NamespaceMember>().pipe(
    Match.discriminator("type")("ExportNamedDeclaration", ({ declaration }) =>
      Predicate.isNullish(declaration)
        ? { emitsValue: true, aliasOffsets: [] }
        : namespaceAliases(declaration),
    ),
    Match.when(isErasedNamespaceMember, () => ({
      emitsValue: false,
      aliasOffsets: [],
    })),
    Match.discriminators("type")({
      TSImportEqualsDeclaration: ({ isExport, moduleReference, start }) => ({
        emitsValue: isExport,
        aliasOffsets:
          !isExport &&
          moduleReference.type !== "TSExternalModuleReference" &&
          !Predicate.isNullish(start)
            ? [start]
            : [],
      }),
      TSModuleDeclaration: ({ body }) => namespaceAliases(body),
      TSModuleBlock: ({ body }) => {
        const declarations = Array.map(body, namespaceAliases);
        const emitsValue = Array.some(
          declarations,
          (declaration) => declaration.emitsValue,
        );
        return {
          emitsValue,
          aliasOffsets: emitsValue
            ? Array.flatMap(
                declarations,
                (declaration) => declaration.aliasOffsets,
              )
            : [],
        };
      },
    }),
    Match.orElse(() => ({ emitsValue: true, aliasOffsets: [] })),
  );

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

type ImportDeclaration = Extract<Statement, { type: "ImportDeclaration" }>;
type ImportSpecifier = ImportDeclaration["specifiers"][number];
type NamedExport = Extract<Statement, { type: "ExportNamedDeclaration" }>;

type StaticImport = Data.TaggedEnum<{
  Value: {
    readonly literal: ImportDeclaration["source"];
    readonly specifiers: ReadonlyArray<ImportSpecifier>;
  };
  SideEffect: { readonly literal: ImportDeclaration["source"] };
  InlineTypeImport: { readonly literal: ImportDeclaration["source"] };
  InlineTypeReexport: { readonly literal: ImportDeclaration["source"] };
  Reexport: {
    readonly literal: ImportDeclaration["source"];
    readonly importedNames: ReadonlyArray<Source.ExportName>;
  };
}>;
const StaticImport = Data.taggedEnum<StaticImport>();

const isValueBinding = (specifier: ImportSpecifier) =>
  specifier.type !== "ImportSpecifier" || specifier.importKind !== "type";

const localExportNames = (statement: NamedExport) =>
  Array.flatMap(statement.specifiers, (specifier) =>
    specifier.type === "ExportSpecifier" && specifier.exportKind !== "type"
      ? [specifier.local.name]
      : [],
  );

const declaredImport = Match.type<ImportDeclaration>().pipe(
  Match.withReturnType<StaticImport | undefined>(),
  Match.when({ importKind: "type" }, () => undefined),
  Match.when(
    ({ specifiers }) => Array.some(specifiers, isValueBinding),
    ({ source, specifiers }) =>
      StaticImport.Value({ literal: source, specifiers }),
  ),
  Match.when(
    ({ specifiers }) => specifiers.length === 0,
    ({ source }) => StaticImport.SideEffect({ literal: source }),
  ),
  Match.orElse(({ source }) =>
    StaticImport.InlineTypeImport({ literal: source }),
  ),
);

const staticImport = Match.type<Statement>().pipe(
  Match.withReturnType<StaticImport | undefined>(),
  Match.discriminators("type")({
    ImportDeclaration: declaredImport,
    ExportAllDeclaration: ({ source, exportKind }) =>
      exportKind === "type"
        ? undefined
        : StaticImport.Reexport({ literal: source, importedNames: [] }),
    ExportNamedDeclaration: (statement) => {
      const { source, exportKind, specifiers } = statement;
      if (exportKind === "type" || Predicate.isNullish(source)) {
        return undefined;
      }
      const inlineTypesOnly =
        specifiers.length > 0 &&
        Array.every(
          specifiers,
          (specifier) =>
            specifier.type === "ExportSpecifier" &&
            specifier.exportKind === "type",
        );
      return inlineTypesOnly
        ? StaticImport.InlineTypeReexport({ literal: source })
        : StaticImport.Reexport({
            literal: source,
            importedNames: Array.map(localExportNames(statement), (name) =>
              Source.ExportName.make(name),
            ),
          });
    },
  }),
  Match.orElse(() => undefined),
);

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

const importedName = Match.type<
  Extract<ImportSpecifier, { type: "ImportSpecifier" }>["imported"]
>().pipe(
  Match.discriminatorsExhaustive("type")({
    Identifier: ({ name }) => name,
    StringLiteral: ({ value }) => value,
  }),
);

const importedBindingNames = Match.type<ImportSpecifier>().pipe(
  Match.discriminatorsExhaustive("type")({
    ImportDefaultSpecifier: () => ["default"],
    ImportNamespaceSpecifier: () => [],
    ImportSpecifier: ({ importKind, imported }) =>
      importKind === "type" ? [] : [importedName(imported)],
  }),
);

const exportedBindings = Match.type<Statement>().pipe(
  Match.discriminators("type")({
    ExportDefaultDeclaration: ({ declaration }) =>
      declaration.type === "Identifier" ? [declaration.name] : [],
    ExportNamedDeclaration: (statement) =>
      statement.exportKind !== "type" && Predicate.isNullish(statement.source)
        ? localExportNames(statement)
        : [],
  }),
  Match.orElse(() => []),
);

const helperNamesFromNamedExport = Match.fn(
  (statement: NamedExport) => statement.declaration,
).pipe(
  Match.discriminator("type")("VariableDeclaration", ({ declarations }) =>
    Array.flatMap(declarations, ({ id }) =>
      id.type === "Identifier" ? [id.name] : [],
    ),
  ),
  Match.orElse((_, { specifiers }) =>
    Array.flatMap(specifiers, (specifier) =>
      specifier.exported.type === "Identifier" ? [specifier.exported.name] : [],
    ),
  ),
);

const helperExportNames = Match.type<Statement>().pipe(
  Match.when(hasDefaultExport, () => ["default"]),
  Match.discriminator("type")("ExportNamedDeclaration", (statement) =>
    statement.exportKind === "type"
      ? []
      : helperNamesFromNamedExport(statement),
  ),
  Match.orElse(() => []),
);

interface ImportLocation {
  readonly moduleSpecifier: Source.ModuleSpecifier;
  readonly line: number;
  readonly column: number;
  readonly start: number;
  readonly end: number;
}

/**
 * @internal
 */
export type ModuleImport = Data.TaggedEnum<{
  Static: ImportLocation & {
    readonly importedNames: ReadonlyArray<Source.ExportName>;
    readonly hasNamespace: boolean;
    readonly form: "value" | "sideEffect" | "reexport" | "bundleOnly";
    readonly forwardsBinding: boolean;
  };
  Dynamic: ImportLocation & { readonly insideFunction: boolean };
  Require: ImportLocation;
}>;
const ModuleImport = Data.taggedEnum<ModuleImport>();

type Expression = Extract<
  Statement,
  { type: "ExpressionStatement" }
>["expression"];
type Syntax = Expression | Statement;
type SyntaxNode = Pick<Statement, "loc"> & { readonly type: string };

const isSyntax = <Kind extends Syntax["type"]>(
  node: SyntaxNode,
  kind: Kind,
): node is Extract<Syntax, { type: Kind }> => node.type === kind;

const position = (node: Pick<Statement, "loc">) => ({
  line: node.loc?.start.line ?? 1,
  column: (node.loc?.start.column ?? 0) + 1,
});
const fromLiteral = (literal: ImportDeclaration["source"]): ImportLocation => ({
  ...position(literal),
  moduleSpecifier: Source.ModuleSpecifier.make(literal.value),
  start: literal.start ?? 0,
  end: literal.end ?? 0,
});

const isModuleExports = (node: SyntaxNode) =>
  isSyntax(node, "MemberExpression") &&
  node.object.type === "Identifier" &&
  node.object.name === "module" &&
  (node.computed
    ? node.property.type === "StringLiteral" &&
      node.property.value === "exports"
    : node.property.type === "Identifier" && node.property.name === "exports");

const isExportTarget = (target: SyntaxNode) =>
  isModuleExports(target) ||
  (isSyntax(target, "MemberExpression") &&
    (isModuleExports(target.object) ||
      (target.object.type === "Identifier" &&
        target.object.name === "exports")));

type ImportContext = {
  readonly importerFilePath: Source.FileSystemPath;
  readonly appSource: boolean;
  readonly insideFunction: boolean;
};

type CallExpression = Extract<Expression, { type: "CallExpression" }>;
type ImportFindings = ReadonlyArray<
  ModuleImport | CommonJsError | ComputedImportError
>;

/**
 * @internal
 */
export const isError = (finding: ImportFindings[number]) =>
  CommonJsError.is(finding) || ComputedImportError.is(finding);

const isRuntimeSyntax = (node: unknown): node is SyntaxNode =>
  typeof node === "object" &&
  node !== null &&
  "type" in node &&
  typeof node.type === "string" &&
  !("importKind" in node && node.importKind === "type");

const isCommonJsImportOrExport = (node: SyntaxNode) =>
  isSyntax(node, "TSExportAssignment") ||
  (isSyntax(node, "TSImportEqualsDeclaration") &&
    node.moduleReference.type === "TSExternalModuleReference") ||
  (isSyntax(node, "AssignmentExpression") && isExportTarget(node.left));

const importsInValue = (
  context: ImportContext,
  value: unknown,
): ImportFindings =>
  Array.isArray(value) || isRuntimeSyntax(value)
    ? importsInSyntax(context, value)
    : [];

const importsInChildren = (
  context: ImportContext,
  node: SyntaxNode,
): ImportFindings => {
  const childContext =
    !context.insideFunction &&
    /Function(?:Declaration|Expression)$|Method$/u.test(node.type)
      ? { ...context, insideFunction: true }
      : context;
  const fields: Record.ReadonlyRecord<string, unknown> = node;
  return Array.flatMap(Record.keys(fields), (key) =>
    importsInValue(childContext, fields[key]),
  );
};

const callTarget = (_context: ImportContext, call: CallExpression) =>
  call.arguments[0];

const importsInDynamicCall = Match.fn(callTarget).pipe(
  Match.discriminator("type")("StringLiteral", (target, context) => [
    ModuleImport.Dynamic({
      ...fromLiteral(target),
      insideFunction: context.insideFunction,
    }),
  ]),
  Match.orElse((_, context, call) =>
    context.appSource
      ? [
          ComputedImportError.make({
            importerFilePath: context.importerFilePath,
            ...position(call),
          }),
        ]
      : importsInChildren(context, call),
  ),
);

const importsInRequireCall = Match.fn(callTarget).pipe(
  Match.discriminator("type")("StringLiteral", (target) => [
    ModuleImport.Require(fromLiteral(target)),
  ]),
  Match.orElse((_, context, call) => importsInChildren(context, call)),
);

const importsInCall = Match.fn(
  (_context: ImportContext, call: CallExpression) => call.callee,
).pipe(
  Match.discriminator("type")("Import", (_, context, call) =>
    importsInDynamicCall(context, call),
  ),
  Match.when({ type: "Identifier", name: "require" }, (_, context, call) =>
    context.appSource
      ? [
          CommonJsError.make({
            importerFilePath: context.importerFilePath,
            ...position(call),
            syntax: "require()",
          }),
        ]
      : importsInRequireCall(context, call),
  ),
  Match.orElse((_, context, call) => importsInChildren(context, call)),
);

const importsInSyntax = Match.fn(
  (_context: ImportContext, node: SyntaxNode | ReadonlyArray<unknown>) => node,
).pipe(
  Match.when(
    (node: unknown): node is ReadonlyArray<unknown> => Array.isArray(node),
    (children, context) =>
      Array.flatMap(children, (child) => importsInValue(context, child)),
  ),
  Match.when(isCommonJsImportOrExport, (node, context) =>
    context.appSource
      ? [
          CommonJsError.make({
            importerFilePath: context.importerFilePath,
            ...position(node),
            syntax: "CommonJS import or export",
          }),
        ]
      : importsInChildren(context, node),
  ),
  Match.when(
    (node) => isSyntax(node, "CallExpression"),
    (call, context) => importsInCall(context, call),
  ),
  Match.orElse((node, context) => importsInChildren(context, node)),
);

type ImportBindings = {
  readonly forwardedBindings: ReadonlyArray<string>;
  readonly emittedBindings: HashSet.HashSet<string> | undefined;
  readonly bundleBindings: HashSet.HashSet<string> | undefined;
  readonly verbatimModuleSyntax: boolean;
};

const sideEffectImport = (literal: StaticImport["literal"]) =>
  ModuleImport.Static({
    ...fromLiteral(literal),
    form: "sideEffect",
    hasNamespace: false,
    importedNames: [],
    forwardsBinding: false,
  });

const retainedImport = Match.fn(
  (_bindings: ImportBindings, edge: StaticImport) => edge,
).pipe(
  Match.withReturnType<
    Data.TaggedEnum.Value<ModuleImport, "Static"> | undefined
  >(),
  Match.tagsExhaustive({
    InlineTypeImport: ({ literal }, { verbatimModuleSyntax }) =>
      verbatimModuleSyntax ? sideEffectImport(literal) : undefined,
    InlineTypeReexport: ({ literal }) => sideEffectImport(literal),
    SideEffect: ({ literal }) => sideEffectImport(literal),
    Reexport: ({ literal, importedNames }) =>
      ModuleImport.Static({
        ...fromLiteral(literal),
        form: "reexport",
        hasNamespace: false,
        importedNames,
        forwardsBinding: false,
      }),
    Value: (edge, { bundleBindings, emittedBindings, forwardedBindings }) => {
      const specifiers =
        bundleBindings === undefined
          ? edge.specifiers
          : Array.filter(edge.specifiers, ({ local }) =>
              HashSet.has(bundleBindings, local.name),
            );
      if (specifiers.length === 0) {
        return undefined;
      }
      const bundleOnly =
        bundleBindings !== undefined &&
        emittedBindings !== undefined &&
        !Array.some(specifiers, ({ local }) =>
          HashSet.has(emittedBindings, local.name),
        );
      return ModuleImport.Static({
        ...fromLiteral(edge.literal),
        form: bundleOnly ? "bundleOnly" : "value",
        hasNamespace: Array.some(
          specifiers,
          ({ type }) => type === "ImportNamespaceSpecifier",
        ),
        importedNames: Array.map(
          Array.flatMap(specifiers, importedBindingNames),
          (name) => Source.ExportName.make(name),
        ),
        forwardsBinding: Array.some(
          specifiers,
          (specifier) =>
            isValueBinding(specifier) &&
            Array.contains(forwardedBindings, specifier.local.name),
        ),
      });
    },
  }),
);

/**
 * @internal
 */
export const analyzeSourceText = (
  sourceText: string,
  absoluteFilePath: string,
  appSource: boolean,
  verbatimModuleSyntax: boolean,
  syntax: "TypeScript" | "JavaScript" = "TypeScript",
) => {
  const {
    program: { body, directives },
    comments,
  } = Parser.parse(sourceText, {
    sourceType: appSource ? "module" : "unambiguous",
    allowReturnOutsideFunction: !appSource,
    sourceFilename: absoluteFilePath,
    plugins:
      syntax === "JavaScript"
        ? []
        : /\.[jt]sx$/u.test(absoluteFilePath)
          ? ["jsx", "typescript"]
          : ["typescript"],
    attachComment: false,
  });
  const statements = Array.map(body, (statement) => ({
    statement,
    edge: staticImport(statement),
  }));
  const localTypeScript = appSource && /\.m?ts$/u.test(absoluteFilePath);
  const emittedBindings =
    localTypeScript &&
    Array.some(statements, ({ edge }) => edge?._tag === "Value")
      ? emittedBindingNames(sourceText, absoluteFilePath)
      : undefined;
  const bundleBindings =
    !verbatimModuleSyntax && emittedBindings !== undefined
      ? bundleBindingNames(body, sourceText, absoluteFilePath, emittedBindings)
      : undefined;
  const hasElidableImports =
    localTypeScript &&
    Array.some(
      statements,
      ({ edge }) =>
        edge?._tag === "InlineTypeImport" ||
        edge?._tag === "InlineTypeReexport" ||
        (edge?._tag === "Value" &&
          emittedBindings !== undefined &&
          Array.some(
            edge.specifiers,
            (specifier) =>
              isValueBinding(specifier) &&
              !HashSet.has(emittedBindings, specifier.local.name),
          )),
    );
  const context = {
    importerFilePath: Source.FileSystemPath.make(absoluteFilePath),
    appSource,
    insideFunction: false,
  };
  const bindings = {
    forwardedBindings: Array.flatMap(body, exportedBindings),
    emittedBindings,
    bundleBindings,
    verbatimModuleSyntax,
  };
  const imports = Array.flatMap(statements, ({ statement, edge }) => {
    const calls = importsInValue(context, statement);
    const moduleImport =
      edge === undefined ? undefined : retainedImport(bindings, edge);
    return moduleImport === undefined ? calls : [moduleImport, ...calls];
  });
  const codeEnd = body.at(-1)?.end ?? directives.at(-1)?.end ?? 0;
  return {
    imports,
    nonTrailingLineComments:
      syntax === "JavaScript"
        ? Array.flatMap(comments ?? [], ({ type, start, end, value }) =>
            type === "CommentLine" &&
            start !== undefined &&
            end !== undefined &&
            start < codeEnd
              ? [{ start, end, value }]
              : [],
          )
        : [],
    hasElidableImports,
    usesNode: Array.some(directives, ({ value }) => value.value === "use node"),
    hasDefaultExport: Array.some(body, hasDefaultExport),
    helperExportNames: Array.map(
      Array.flatMap(body, helperExportNames),
      (name) => Source.ExportName.make(name),
    ),
  };
};
