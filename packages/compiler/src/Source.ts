/**
 * Import origins known before any application code runs.
 */
import * as Schema from "effect/Schema";
import * as String from "effect/String";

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

const [spec, impl, table, config, ...special] = Role.literals;

/**
 * Optional top-level modules under `confect/`. Middleware and native handlers
 * are imports, not entry points.
 *
 * @category Schemas
 */
export const Special = Role.pick(special);

/**
 * The role of an optional top-level module.
 *
 * @category Models
 */
export type Special = typeof Special.Type;

const absolute = Schema.isPattern(/^(?:\/|[A-Za-z]:[\\/]|\\\\)/u);
const logical = Schema.isPattern(/^(?!\/)[^\\]+$/u);
const sameModule = Schema.makeFilter<{
  readonly file: string;
  readonly path: string;
}>(({ file, path }) => {
  const normalized = String.replaceAll("\\", "/")(file);
  const suffix = String.replace(/^(?:\.\.\/)+/u, "")(path);
  return (
    normalized === suffix ||
    String.endsWith(`/${suffix}`)(normalized) ||
    "File and logical path must identify the same module"
  );
});

const group = <const R extends typeof spec | typeof impl>(role: R) =>
  Schema.Struct({
    role: Role.pick([role]),
    file: Schema.TemplateLiteral([
      Schema.String,
      Schema.Literals(["/confect/", "\\confect\\"]),
      Schema.String,
      `.${role}.ts` as const,
    ]).check(absolute),
    path: Schema.TemplateLiteral([
      Schema.String,
      "confect/",
      Schema.String,
      `.${role}.ts` as const,
    ]).check(logical),
    exportName: Schema.Literal("default"),
  }).check(sameModule);

/**
 * A group spec module and its default export.
 *
 * @category Schemas
 */
export const Spec = group(spec);

/**
 * A group implementation module and its default export.
 *
 * @category Schemas
 */
export const Impl = group(impl);

/**
 * An unnamed table definition under `confect/tables/`.
 *
 * @category Schemas
 */
export const Table = Schema.Struct({
  role: Role.pick([table]),
  exportName: Schema.Literal("default"),
  file: Schema.TemplateLiteral([
    Schema.String,
    Schema.Literals(["/confect/tables/", "\\confect\\tables\\"]),
    Schema.String,
    ".ts",
  ]).check(absolute),
  path: Schema.TemplateLiteral([
    Schema.String,
    "confect/tables/",
    Schema.String,
    ".ts",
  ]).check(logical),
}).check(sameModule);

/**
 * The app definition in the configured Convex functions directory.
 *
 * @category Schemas
 */
export const Config = Schema.Struct({
  role: Role.pick([config]),
  file: Schema.TemplateLiteral([
    Schema.String,
    Schema.Literals(["/", "\\"]),
    "convex.config.ts",
  ]).check(absolute),
  path: Schema.TemplateLiteral([Schema.String, "convex.config.ts"]).check(
    logical,
  ),
  exportName: Schema.Literal("default"),
}).check(sameModule);

const entry = <const R extends Special>(role: Schema.Literal<R>) =>
  Schema.Struct({
    role,
    file: Schema.TemplateLiteral([
      Schema.String,
      Schema.Literals(["/confect/", "\\confect\\"]),
      role,
      ".ts",
    ]).check(absolute),
    path: Schema.TemplateLiteral([
      Schema.String,
      "confect/",
      role,
      ".ts",
    ]).check(logical),
    exportName: Schema.Literal("default"),
  }).check(sameModule);

/**
 * A special entry point whose file name matches its role.
 *
 * @category Schemas
 */
export const Entry = Special.mapMembers(
  ([auth, http, crons, global, query, mutation, action, nodeAction]) =>
    [
      entry(auth),
      entry(http),
      entry(crons),
      entry(global),
      entry(query),
      entry(mutation),
      entry(action),
      entry(nodeAction),
    ] as const,
);

/**
 * Only table definitions and group specs can be inspected before implementation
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

/**
 * The role, absolute file and slash-separated logical path of a default export.
 * Use `file` to import it and `path` to identify it in the project.
 *
 * @category Models
 */
export type Origin =
  | Inspectable
  | typeof Impl.Type
  | typeof Config.Type
  | typeof Entry.Type;
