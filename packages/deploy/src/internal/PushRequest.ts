import { Artifact } from "@confect/bundle";
import type * as Functions from "@distilled.cloud/convex/unstable/functions";
import * as Array from "effect/Array";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import type * as Push from "./Push";
import { Source } from "@confect/compiler";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as PushError from "./PushError";

type Definition = Artifact.Contents["definition"];
type Modules = Artifact.Contents["modules"];

const moduleConfig = ({
  path,
  source,
  sourceMap,
  runtime,
}: Modules[number]): Functions.ModuleConfig => ({
  path,
  source,
  sourceMap,
  environment: runtime === "Node" ? "node" : "isolate",
});

const definitionConfig = (
  { path, source, sourceMap, dependencies }: Definition,
  modules: Modules,
  udfServerVersion: Artifact.Contents["options"]["convexVersion"],
) => ({
  definition: { path, source, sourceMap, environment: "isolate" },
  dependencies: [...dependencies],
  udfServerVersion,
  ...Array.findFirst(modules, (module) => module.role === "schema").pipe(
    Option.match({
      onSome: (schema) => ({ schema: moduleConfig(schema) }),
      onNone: () => ({}),
    }),
  ),
});

const functions = (modules: Modules) =>
  Array.map(
    Array.filter(modules, (module) => module.role !== "schema"),
    moduleConfig,
  );

const startRequest = (
  { contents: { definition, modules, components, options } }: Artifact.Artifact,
  adminKey: Push.AdminKey,
): Functions.StartPushRequest => ({
  adminKey,
  functions: `${options.functionsDirectory}/`,
  dryRun: false,
  appDefinition: {
    ...definitionConfig(definition, modules, options.convexVersion),
    changedModules: functions(modules),
  },
  componentDefinitions: Array.map(components, (component) => ({
    ...definitionConfig(
      component.definition,
      component.modules,
      options.convexVersion,
    ),
    definitionPath: component.definitionPath,
    functions: functions(component.modules),
  })),
  nodeDependencies: Array.map(
    options.externalPackages,
    ({ name, version }) => ({ name, version }),
  ),
  ...(options.nodeVersion === null
    ? null
    : { nodeVersion: options.nodeVersion }),
  ...(options.nodeDefaultMemoryMb === null
    ? null
    : { nodeDefaultMemoryMb: options.nodeDefaultMemoryMb }),
});

/**
 * @internal
 */
export const fromArtifact = (
  artifact: Artifact.Artifact,
  adminKey: Push.AdminKey,
) => {
  const mountName =
    PushError.UnsupportedMountNameError.fields.mountName.literal;
  const usesUnsupportedName = ({ definition }: SubmittedComponent) =>
    Array.some(definition.mounts, (mount) => mount.name === mountName);
  return usesUnsupportedName(artifact.contents) ||
    Array.some(artifact.contents.components, usesUnsupportedName)
    ? Result.fail(PushError.UnsupportedMountNameError.make({ mountName }))
    : Result.succeed(startRequest(artifact, adminKey));
};

const SchemaIds = Schema.Record(
  Artifact.ComponentPath,
  Schema.NullOr(
    Schema.NonEmptyString.pipe(Schema.brand("@confect/deploy/SchemaId")),
  ),
);
const ComponentIds = Schema.Record(
  Artifact.ComponentPath,
  Schema.String.pipe(Schema.brand("@confect/deploy/ComponentId")),
);
const ObjectFields = Schema.Record(Schema.String, Schema.Unknown);
const DefinitionPackages = Schema.Record(Artifact.DefinitionPath, ObjectFields);
const Component = Schema.Struct({
  definitionPath: Artifact.DefinitionPath,
  componentPath: Artifact.ComponentPath,
  childComponents: Schema.Record(Source.MountName, ObjectFields),
});
const Analysis = Schema.Record(
  Artifact.DefinitionPath,
  Schema.Struct({
    functions: Schema.Record(Artifact.ModulePath, ObjectFields),
    udfConfig: Schema.Struct({ serverVersion: Schema.String }),
    schema: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)),
  }),
);

type SubmittedComponent = Pick<Artifact.Contents, "definition" | "modules">;

const hasSchema = (modules: Modules) =>
  Array.some(modules, (module) => module.role === "schema");

const matchesModuleDiff = (
  { definition, modules }: SubmittedComponent,
  { added, removed }: Functions.ModuleDiff,
) => {
  const paths = HashSet.fromIterable([
    definition.path,
    ...Array.map(modules, (module) => module.path),
  ]);
  return (
    Array.every(added, (path) => HashSet.has(paths, path)) &&
    Array.every(removed, (path) => !HashSet.has(paths, path))
  );
};

const matchesInstances = (
  contents: Artifact.Contents,
  schemaIds: typeof SchemaIds.Type,
  app?: unknown,
  componentDiffs?: Functions.ComponentDiffMap,
) => {
  const definitions = Record.fromIterableBy(
    contents.components,
    (component) => component.definitionPath,
  );
  const visit = (
    component: SubmittedComponent,
    definitionPath: Artifact.DefinitionPath,
    componentPath: Artifact.ComponentPath,
    instance: unknown,
  ): number => {
    const { definition, modules } = component;
    const expectsSchema = hasSchema(modules);
    if (
      !Record.has(schemaIds, componentPath) ||
      (schemaIds[componentPath] !== null) !== expectsSchema
    ) {
      return 0;
    }
    if (componentDiffs !== undefined) {
      const diff = componentDiffs[componentPath];
      if (
        !Record.has(componentDiffs, componentPath) ||
        diff === undefined ||
        (diff.udfConfigDiff !== null &&
          diff.udfConfigDiff.nextVersion !== contents.options.convexVersion) ||
        (diff.schemaDiff !== null &&
          (diff.schemaDiff.nextSchema !== null) !== expectsSchema) ||
        !matchesModuleDiff(component, diff.moduleDiff)
      ) {
        return 0;
      }
    }
    const children =
      Schema.is(Component)(instance) &&
      instance.definitionPath === definitionPath &&
      instance.componentPath === componentPath
        ? instance.childComponents
        : undefined;
    if (
      app !== undefined &&
      (children === undefined ||
        Record.size(children) !== definition.mounts.length)
    ) {
      return 0;
    }
    return Array.reduce(definition.mounts, 1, (count, mount) => {
      if (count === 0) {
        return 0;
      }
      const path = Artifact.ComponentPath.make(
        componentPath === "" ? mount.name : `${componentPath}/${mount.name}`,
      );
      const mountedCount = visit(
        definitions[mount.definitionPath],
        mount.definitionPath,
        path,
        children?.[mount.name],
      );
      return mountedCount === 0 ? 0 : count + mountedCount;
    });
  };
  const count = visit(
    contents,
    Artifact.DefinitionPath.make(""),
    Artifact.ComponentPath.make(""),
    app,
  );
  return count > 0 && count === Record.size(schemaIds);
};

/**
 * @internal
 */
export const matchesSchemaChange = (
  contents: Artifact.Contents,
  { schemaIds, allocatedComponentIds, indexDiffs }: Functions.SchemaChange,
  app?: unknown,
) =>
  Schema.is(SchemaIds)(schemaIds) &&
  Schema.is(ComponentIds)(allocatedComponentIds) &&
  matchesInstances(contents, schemaIds, app) &&
  Array.every(Record.keys(allocatedComponentIds), (path) =>
    Record.has(schemaIds, Artifact.ComponentPath.make(path)),
  ) &&
  (indexDiffs === undefined ||
    Array.every(Record.keys(indexDiffs), (path) =>
      Record.has(schemaIds, Artifact.ComponentPath.make(path)),
    ));

const StartBody = Schema.fromJsonString(Schema.Unknown);

/**
 * @internal
 */
export const canForwardEnvironment = (text: string) => {
  const body = Schema.decodeResult(StartBody)(text);
  return (
    Result.isSuccess(body) &&
    Predicate.hasProperty(body.success, "environmentVariables") &&
    Predicate.isObject(body.success.environmentVariables) &&
    !Record.has(body.success.environmentVariables, "__proto__")
  );
};

/**
 * @internal
 */
export const matchesStart = (
  contents: Artifact.Contents,
  {
    analysis,
    appAuth,
    componentDefinitionPackages,
    externalDepsId,
    schemaChange,
    app,
  }: Functions.StartPushResponse,
) => {
  if (
    (appAuth.length > 0 &&
      !Array.some(contents.modules, (module) => module.role === "auth")) ||
    (contents.options.externalPackages.length === 0
      ? externalDepsId !== null
      : !Schema.is(Schema.NonEmptyString)(externalDepsId)) ||
    !Schema.is(Analysis)(analysis) ||
    !Schema.is(DefinitionPackages)(componentDefinitionPackages) ||
    !Schema.is(Component)(app) ||
    !matchesSchemaChange(contents, schemaChange, app)
  ) {
    return false;
  }
  const matchesDefinition = (
    definitionPath: Artifact.DefinitionPath,
    modules: Modules,
  ) => {
    const entries = Array.filter(
      modules,
      ({ role }) => role !== "schema" && role !== "chunk",
    );
    const analyzed = analysis[definitionPath];
    return (
      Record.has(componentDefinitionPackages, definitionPath) &&
      Record.has(analysis, definitionPath) &&
      analyzed.udfConfig.serverVersion === contents.options.convexVersion &&
      (analyzed.schema !== null) === hasSchema(modules) &&
      Record.size(analyzed.functions) === entries.length &&
      Array.every(entries, ({ path }) => Record.has(analyzed.functions, path))
    );
  };
  return (
    Record.size(analysis) === contents.components.length + 1 &&
    Record.size(componentDefinitionPackages) === Record.size(analysis) &&
    matchesDefinition(Artifact.DefinitionPath.make(""), contents.modules) &&
    Array.every(contents.components, (component) =>
      matchesDefinition(component.definitionPath, component.modules),
    )
  );
};

const IndexCount = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const SchemaStatus = Schema.Union([
  Schema.Struct({ type: Schema.Literal("complete") }),
  Schema.Struct({ type: Schema.Literal("raceDetected") }),
  Schema.Struct({
    type: Schema.Literal("failed"),
    componentPath: Artifact.ComponentPath,
    error: Schema.String,
    tableName: Schema.NullOr(Source.TableName),
  }),
  Schema.Struct({
    type: Schema.Literal("inProgress"),
    components: Schema.Record(
      Artifact.ComponentPath,
      Schema.Struct({
        schemaValidationComplete: Schema.Boolean,
        indexesComplete: IndexCount,
        indexesTotal: IndexCount,
      }),
    ),
  }),
]);

/**
 * @internal
 */
export const matchesSchemaStatus = (
  { schemaIds }: Functions.SchemaChange,
  status: Functions.SchemaStatus,
) => {
  if (!Schema.is(SchemaIds)(schemaIds) || !Schema.is(SchemaStatus)(status)) {
    return false;
  }
  const paths = Record.keys(Record.filter(schemaIds, (id) => id !== null));
  return Match.value(status).pipe(
    Match.when({ type: "failed" }, ({ componentPath }) =>
      Array.contains(paths, componentPath),
    ),
    Match.when(
      { type: "inProgress" },
      ({ components }) =>
        Record.size(components) === paths.length &&
        Array.every(paths, (path) => Record.has(components, path)),
    ),
    Match.whenOr({ type: "complete" }, { type: "raceDetected" }, () => true),
    Match.exhaustive,
  );
};

const ExistingComponentChange = Schema.Literals(["modify", "remount"]);

/**
 * @internal
 */
export const matchesFinish = (
  contents: Artifact.Contents,
  {
    app,
    schemaChange: { schemaIds, allocatedComponentIds },
    componentDefinitionPackages,
  }: Functions.StartPushResponse,
  { componentDiffs, definitionDiffs }: Functions.FinishPushResponse,
) =>
  Schema.is(SchemaIds)(schemaIds) &&
  Schema.is(ComponentIds)(allocatedComponentIds) &&
  Schema.is(DefinitionPackages)(componentDefinitionPackages) &&
  matchesInstances(contents, schemaIds, app, componentDiffs) &&
  Array.every(Record.keys(componentDefinitionPackages), (path) =>
    Record.has(definitionDiffs, path),
  ) &&
  Array.every(Record.keys(schemaIds), (path) =>
    Record.has(allocatedComponentIds, path)
      ? componentDiffs[path]?.diffType.type === "create"
      : Schema.is(ExistingComponentChange)(componentDiffs[path]?.diffType.type),
  ) &&
  Array.every(
    Record.keys(componentDiffs),
    (path) =>
      Record.has(schemaIds, Artifact.ComponentPath.make(path)) ||
      (componentDiffs[path]?.diffType.type === "unmount" &&
        componentDiffs[path].moduleDiff.added.length === 0),
  );
