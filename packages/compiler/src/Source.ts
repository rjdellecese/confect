/**
 * Import origins known before any application code runs.
 */
import * as Array from "effect/Array";
import * as Match from "effect/Match";
import type * as Path from "effect/Path";
import type * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as ModulePath from "./internal/ModulePath.ts";

/**
 * All roles a module can play in the project inventory, including optional
 * modules and the Convex app definition.
 *
 * @category Schemas
 */
export const Role = Schema.Literals([
  "spec",
  "impl",
  "table",
  "config",
  "auth",
  "http",
  "crons",
  "dependencies",
  "dependencies.query",
  "dependencies.mutation",
  "dependencies.action",
  "dependencies.nodeAction",
]);

/**
 * A role recognized by discovery, not an arbitrary file stem.
 *
 * @category Models
 */
export type Role = typeof Role.Type;

const [
  specRole,
  implRole,
  tableRole,
  applicationDefinitionRole,
  ...optionalRoles
] = Role.literals;

/**
 * Roles of optional entry points directly under `confect/`. The Convex app
 * definition has its own `config` role, even when it lives in `confect/`.
 * Middleware and native handlers are imports, not entry points.
 *
 * @category Schemas
 */
export const OptionalRole = Role.pick(optionalRoles);

/**
 * The role of an optional top-level `confect/` entry point.
 *
 * @category Models
 */
export type OptionalRole = typeof OptionalRole.Type;

const isAbsoluteFilePath = Schema.makeFilter<string>(ModulePath.isAbsolute);
const isLogicalModulePath = Schema.isPattern(/^(?!\/|[A-Za-z]:\/)[^\\]+$/u);
const identifiesSameModule = Schema.makeFilter<{
  readonly absoluteFilePath: string;
  readonly logicalModulePath: string;
}>(({ absoluteFilePath, logicalModulePath }) => {
  const normalizedFilePath = String.replaceAll("\\", "/")(absoluteFilePath);
  const modulePathSuffix = String.replace(
    /^(?:\.\.\/)+/u,
    "",
  )(logicalModulePath);
  return (
    String.endsWith(`/${modulePathSuffix}`)(normalizedFilePath) ||
    "File and logical path must identify the same module"
  );
});

const groupSourceSchema = <
  const GroupRole extends typeof specRole | typeof implRole,
>(
  role: GroupRole,
) =>
  Schema.Struct({
    role: Role.pick([role]),
    absoluteFilePath: Schema.TemplateLiteral([
      Schema.String,
      Schema.Literals(["/confect/", "\\confect\\"]),
      Schema.String,
      `.${role}.ts` as const,
    ]).check(isAbsoluteFilePath),
    logicalModulePath: Schema.TemplateLiteral([
      Schema.String,
      "confect/",
      Schema.String,
      `.${role}.ts` as const,
    ]).check(isLogicalModulePath),
    exportName: Schema.Literal("default"),
  }).check(identifiesSameModule);

/**
 * A group Spec module and its default export.
 *
 * @category Schemas
 */
export const Spec = groupSourceSchema(specRole);

/**
 * A group Impl module and its default export.
 *
 * @category Schemas
 */
export const Impl = groupSourceSchema(implRole);

/**
 * An unnamed table definition under `confect/tables/`.
 *
 * @category Schemas
 */
export const Table = Schema.Struct({
  role: Role.pick([tableRole]),
  exportName: Schema.Literal("default"),
  absoluteFilePath: Schema.TemplateLiteral([
    Schema.String,
    Schema.Literals(["/confect/tables/", "\\confect\\tables\\"]),
    Schema.String,
    ".ts",
  ]).check(isAbsoluteFilePath),
  logicalModulePath: Schema.TemplateLiteral([
    Schema.String,
    "confect/tables/",
    Schema.String,
    ".ts",
  ]).check(isLogicalModulePath),
}).check(identifiesSameModule);

/**
 * The root app in `confect/app.ts` or the configured functions directory's
 * `convex.config.ts`.
 *
 * @category Schemas
 */
export const ApplicationDefinition = Schema.Struct({
  role: Role.pick([applicationDefinitionRole]),
  absoluteFilePath: Schema.Union([
    Schema.TemplateLiteral([
      Schema.String,
      Schema.Literals(["/", "\\"]),
      "convex.config.ts",
    ]),
    Schema.TemplateLiteral([
      Schema.String,
      Schema.Literals(["/confect/", "\\confect\\"]),
      "app.ts",
    ]),
  ]).check(isAbsoluteFilePath),
  logicalModulePath: Schema.TemplateLiteral([
    Schema.String,
    Schema.Literals(["convex.config.ts", "confect/app.ts"]),
  ]).check(isLogicalModulePath),
  exportName: Schema.Literal("default"),
}).check(identifiesSameModule);

const entrySource = <const EntryRole extends OptionalRole>(
  role: Schema.Literal<EntryRole>,
) =>
  Schema.Struct({
    role,
    absoluteFilePath: Schema.TemplateLiteral([
      Schema.String,
      Schema.Literals(["/confect/", "\\confect\\"]),
      role,
      ".ts",
    ]).check(isAbsoluteFilePath),
    logicalModulePath: Schema.TemplateLiteral([
      Schema.String,
      "confect/",
      role,
      ".ts",
    ]).check(isLogicalModulePath),
    exportName: Schema.Literal("default"),
  }).check(identifiesSameModule);

/**
 * An optional top-level entry point whose file name matches its role.
 *
 * @category Schemas
 */
export const Entry = OptionalRole.mapMembers(
  ([
    authRole,
    httpRole,
    cronsRole,
    dependenciesRole,
    queryDependenciesRole,
    mutationDependenciesRole,
    actionDependenciesRole,
    nodeActionDependenciesRole,
  ]) =>
    [
      entrySource(authRole),
      entrySource(httpRole),
      entrySource(cronsRole),
      entrySource(dependenciesRole),
      entrySource(queryDependenciesRole),
      entrySource(mutationDependenciesRole),
      entrySource(actionDependenciesRole),
      entrySource(nodeActionDependenciesRole),
    ] as const,
);

/**
 * Only table definitions and group Specs can be inspected before Impl
 * validation.
 *
 * @category Schemas
 */
export const Inspectable = Schema.Union([Spec, Table]);

/**
 * A module whose default export the declaration evaluator can load.
 *
 * @category Models
 */
export type Inspectable = typeof Inspectable.Type;

const Source = Schema.Union([Spec, Impl, Table, ApplicationDefinition, Entry]);

/**
 * The role, absolute file path and slash-separated logical module path of a
 * default export. Import `absoluteFilePath` and use `logicalModulePath` as the
 * project-relative identifier.
 *
 * @category Models
 */
export type Source = typeof Source.Type;

/**
 * Derives a source from the package root, role and absolute file path. Modules
 * outside the package retain their leading `../` segments.
 *
 * @category Constructors
 */
export function fromFile<const SourceRole extends Role>(
  path: Path.Path,
  packageRoot: string,
  role: SourceRole,
  absoluteFilePath: string,
): Result.Result<
  Extract<Source, { readonly role: SourceRole }>,
  Schema.SchemaError
>;
export function fromFile(
  path: Path.Path,
  packageRoot: string,
  role: Role,
  absoluteFilePath: string,
): Result.Result<Source, Schema.SchemaError> {
  return Schema.decodeUnknownResult(Source)({
    role,
    absoluteFilePath,
    logicalModulePath: Array.join(
      String.split(path.relative(packageRoot, absoluteFilePath), path.sep),
      "/",
    ),
    exportName: "default",
  });
}

/**
 * Returns the absolute path of the Impl paired with a Spec, or vice versa.
 *
 * @category Getters
 */
export const siblingFilePath = (
  groupSource: typeof Spec.Type | typeof Impl.Type,
) =>
  Match.value(groupSource).pipe(
    Match.discriminatorsExhaustive("role")({
      spec: ({ absoluteFilePath }) =>
        String.replace(absoluteFilePath, /\.spec\.ts$/u, ".impl.ts"),
      impl: ({ absoluteFilePath }) =>
        String.replace(absoluteFilePath, /\.impl\.ts$/u, ".spec.ts"),
    }),
  );
