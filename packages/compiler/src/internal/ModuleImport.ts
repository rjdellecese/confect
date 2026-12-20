import * as Parser from "@babel/parser";
import * as Array from "effect/Array";
import * as Record from "effect/Record";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

const location = {
  importerFilePath: Schema.String,
  line: Schema.Int,
  column: Schema.Int,
};

const CommonJsErrorTypeId = "~@confect/compiler/Helpers/CommonJsError";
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
  "~@confect/compiler/Helpers/ComputedImportError";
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

const StaticImportErrorTypeId = "~@confect/compiler/Helpers/StaticImportError";
/**
 * Declarations and generated helpers must be linked statically.
 *
 * @category Errors
 */
export class StaticImportError extends Schema.TaggedError<StaticImportError>()(
  "StaticImportError",
  { ...location, moduleSpecifier: Schema.String },
) {
  readonly [StaticImportErrorTypeId] = StaticImportErrorTypeId;
  static is(value: unknown): value is StaticImportError {
    return Predicate.hasProperty(value, StaticImportErrorTypeId);
  }
  override get message() {
    return `${this.importerFilePath}:${this.line}:${this.column}: Use a static value import for ${this.moduleSpecifier}. Reserve literal import() for lazy handler code, not declarations or Confect helpers.`;
  }
}

const HelperPathErrorTypeId = "~@confect/compiler/Helpers/HelperPathError";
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
  "~@confect/compiler/Helpers/PackageBoundaryError";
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
  StaticImportError,
  HelperPathError,
  PackageBoundaryError,
]);

/**
 * @internal
 */
export type Violation = typeof Violation.Type;

type Statement = ReturnType<typeof Parser.parse>["program"]["body"][number];

const staticImports = (statement: Statement) => {
  if (statement.type === "ImportDeclaration") {
    if (
      statement.importKind === "type" ||
      (statement.specifiers.length > 0 &&
        Array.every(
          statement.specifiers,
          (specifier) =>
            specifier.type === "ImportSpecifier" &&
            specifier.importKind === "type",
        ))
    ) {
      return [];
    }
    return [statement.source];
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
      return [];
    }
    return [statement.source];
  }
  return [];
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
        specifier.type === "ExportSpecifier" &&
        specifier.exportKind !== "type" &&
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
      readonly form: "value" | "sideEffect" | "reexport";
      readonly forwardsBinding: boolean;
    }
  | { readonly kind: "dynamic"; readonly deferred: boolean }
  | { readonly kind: "require" }
) & {
  readonly moduleSpecifier: string;
  readonly line: number;
  readonly column: number;
  readonly start: number;
  readonly end: number;
};

const ImportCall = Schema.Struct({
  type: Schema.Literal("CallExpression"),
  callee: Schema.Union([
    Schema.Struct({ type: Schema.Literal("Import") }),
    Schema.Struct({
      type: Schema.Literal("Identifier"),
      name: Schema.Literal("require"),
    }),
  ]),
  arguments: Schema.TupleWithRest(
    Schema.Tuple([
      Schema.Struct({
        type: Schema.Literal("StringLiteral"),
        value: Schema.String,
        start: Schema.Int,
        end: Schema.Int,
        loc: Schema.Struct({
          start: Schema.Struct({ line: Schema.Int, column: Schema.Int }),
        }),
      }),
    ]),
    [Schema.Unknown],
  ),
});

const Identifier = (name: string) =>
  Schema.Struct({
    type: Schema.Literal("Identifier"),
    name: Schema.Literal(name),
  });
const Member = (object: string, property: string) =>
  Schema.Struct({
    type: Schema.Literal("MemberExpression"),
    object: Identifier(object),
    property: Schema.Union([
      Identifier(property),
      Schema.Struct({
        type: Schema.Literal("StringLiteral"),
        value: Schema.Literal(property),
      }),
    ]),
  });
const isCommonJs = Schema.is(
  Schema.Union([
    Schema.Struct({
      type: Schema.Literals([
        "TSExportAssignment",
        "TSImportEqualsDeclaration",
      ]),
    }),
    Schema.Struct({
      type: Schema.Literal("AssignmentExpression"),
      left: Schema.Union([
        Member("module", "exports"),
        Schema.Struct({
          type: Schema.Literal("MemberExpression"),
          object: Schema.Union([
            Identifier("exports"),
            Member("module", "exports"),
          ]),
        }),
      ]),
    }),
    Schema.Struct({
      type: Schema.Literal("MemberExpression"),
      object: Schema.Struct({ type: Schema.Literal("MetaProperty") }),
      property: Identifier("require"),
    }),
    Schema.Struct({
      type: Schema.Literal("CallExpression"),
      callee: Schema.Union([
        Identifier("require"),
        Member("module", "require"),
      ]),
    }),
  ]),
);
const moduleBindings = (statement: Statement): ReadonlyArray<string> => {
  if (
    statement.type !== "ImportDeclaration" ||
    statement.importKind === "type" ||
    !/^(?:node:)?module$/u.test(statement.source.value)
  ) {
    return [];
  }
  return Array.flatMap(statement.specifiers, (specifier) => {
    if (specifier.type !== "ImportSpecifier") {
      return [specifier.local.name];
    }
    const name =
      specifier.imported.type === "Identifier"
        ? specifier.imported.name
        : specifier.imported.value;
    return specifier.importKind !== "type" &&
      (name === "default" || name === "Module")
      ? [specifier.local.name]
      : [];
  });
};
const IdentifierReference = Schema.Struct({
  type: Schema.Literal("Identifier"),
  name: Schema.String,
});
const CreateRequireKey = Schema.Union([
  Identifier("createRequire"),
  Schema.Struct({
    type: Schema.Literal("StringLiteral"),
    value: Schema.Literal("createRequire"),
  }),
]);
const isStaticKey = (key: typeof CreateRequireKey.Type, computed: boolean) =>
  !computed || key.type === "StringLiteral";
const isCreateRequireMember = Schema.is(
  Schema.Struct({
    type: Schema.Literals(["MemberExpression", "OptionalMemberExpression"]),
    object: IdentifierReference,
    computed: Schema.Boolean,
    property: CreateRequireKey,
  }),
);
const isDestructuring = Schema.is(
  Schema.Struct({
    type: Schema.Literal("VariableDeclarator"),
    init: IdentifierReference,
    id: Schema.Struct({
      type: Schema.Literal("ObjectPattern"),
      properties: Schema.Array(Schema.Unknown),
    }),
  }),
);
const isCreateRequireProperty = Schema.is(
  Schema.Struct({
    type: Schema.Literal("ObjectProperty"),
    computed: Schema.Boolean,
    key: CreateRequireKey,
  }),
);
const readsCreateRequire = (node: unknown, bindings: ReadonlyArray<string>) =>
  isCreateRequireMember(node)
    ? isStaticKey(node.property, node.computed) &&
      Array.contains(bindings, node.object.name)
    : isDestructuring(node) &&
      Array.contains(bindings, node.init.name) &&
      Array.some(
        node.id.properties,
        (property) =>
          isCreateRequireProperty(property) &&
          isStaticKey(property.key, property.computed),
      );
const isDynamic = Schema.is(
  Schema.Struct({
    type: Schema.Literal("CallExpression"),
    callee: Schema.Struct({ type: Schema.Literal("Import") }),
  }),
);
const hasLocation = Schema.is(
  Schema.Struct({
    loc: Schema.Struct({
      start: Schema.Struct({ line: Schema.Int, column: Schema.Int }),
    }),
  }),
);
const importCalls = (
  node: unknown,
  importerFilePath: string,
  appSource: boolean,
  nodeModuleBindings: ReadonlyArray<string>,
  deferred = false,
): ReadonlyArray<ModuleImport | CommonJsError | ComputedImportError> => {
  if (Array.isArray(node)) {
    return Array.flatMap(node, (child) =>
      importCalls(
        child,
        importerFilePath,
        appSource,
        nodeModuleBindings,
        deferred,
      ),
    );
  }
  if (
    !Predicate.isObject(node) ||
    !("type" in node) ||
    typeof node.type !== "string"
  ) {
    return [];
  }
  if ("importKind" in node && node.importKind === "type") {
    return [];
  }
  const createsRequire =
    nodeModuleBindings.length > 0 &&
    readsCreateRequire(node, nodeModuleBindings);
  if (appSource && (isCommonJs(node) || createsRequire) && hasLocation(node)) {
    return [
      CommonJsError.make({
        importerFilePath,
        line: node.loc.start.line,
        column: node.loc.start.column + 1,
        syntax: createsRequire
          ? "node:module.createRequire"
          : node.type === "CallExpression"
            ? "require()"
            : "CommonJS import or export",
      }),
    ];
  }
  if (node.type === "CallExpression" && Schema.is(ImportCall)(node)) {
    const [literal] = node.arguments;
    return [
      {
        ...(node.callee.type === "Import"
          ? { kind: "dynamic" as const, deferred }
          : { kind: "require" as const }),
        moduleSpecifier: literal.value,
        line: literal.loc.start.line,
        column: literal.loc.start.column + 1,
        start: literal.start,
        end: literal.end,
      },
    ];
  }
  if (appSource && isDynamic(node) && hasLocation(node)) {
    return [
      ComputedImportError.make({
        importerFilePath,
        line: node.loc.start.line,
        column: node.loc.start.column + 1,
      }),
    ];
  }
  const insideFunction =
    deferred || /Function(?:Declaration|Expression)$|Method$/u.test(node.type);
  return Array.flatMap(Record.values(node), (child) =>
    importCalls(
      child,
      importerFilePath,
      appSource,
      nodeModuleBindings,
      insideFunction,
    ),
  );
};

/**
 * @internal
 */
export const fromSourceText = (
  sourceText: string,
  absoluteFilePath: string,
  appSource: boolean,
) => {
  const { body } = Parser.parse(sourceText, {
    sourceType: appSource ? "module" : "unambiguous",
    allowReturnOutsideFunction: !appSource,
    sourceFilename: absoluteFilePath,
    plugins: ["typescript"],
    attachComment: false,
  }).program;
  const forwarded = Array.flatMap(body, exportedBindings);
  const nodeModuleBindings = Array.flatMap(body, moduleBindings);
  const imports = Array.flatMap(body, (statement) => [
    ...Array.map(staticImports(statement), (literal): ModuleImport => ({
      kind: "static",
      form:
        statement.type !== "ImportDeclaration"
          ? "reexport"
          : statement.specifiers.length === 0
            ? "sideEffect"
            : "value",
      importedNames: importedNames(statement),
      forwardsBinding:
        statement.type === "ImportDeclaration" &&
        Array.some(
          statement.specifiers,
          (specifier) =>
            (specifier.type !== "ImportSpecifier" ||
              specifier.importKind !== "type") &&
            Array.contains(forwarded, specifier.local.name),
        ),
      start: literal.start ?? 0,
      end: literal.end ?? 0,
      line: literal.loc?.start.line ?? 1,
      column: (literal.loc?.start.column ?? 0) + 1,
      moduleSpecifier: literal.value,
    })),
    ...importCalls(statement, absoluteFilePath, appSource, nodeModuleBindings),
  ]);
  return {
    imports,
    defaultExport: Array.some(body, hasDefaultExport),
    helperExportNames: Array.flatMap(body, helperExportNames),
  };
};
