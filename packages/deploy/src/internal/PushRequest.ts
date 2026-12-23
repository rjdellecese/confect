import type { Artifact } from "@confect/bundle";
import type * as Functions from "@distilled.cloud/convex/unstable/functions";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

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
  udfServerVersion: string,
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

/**
 * @internal
 */
export const fromArtifact = (
  { contents: { definition, modules, components, options } }: Artifact.Artifact,
  adminKey: Redacted.Redacted<string>,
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

const SchemaIds = Schema.Record(Schema.String, Schema.NullOr(Schema.String));
const ComponentIds = Schema.Record(Schema.String, Schema.String);
const ObjectMap = Schema.Record(
  Schema.String,
  Schema.Record(Schema.String, Schema.Unknown),
);
const Component = Schema.Struct({
  definitionPath: Schema.String,
  componentPath: Schema.String,
  childComponents: ObjectMap,
});
const Analysis = Schema.Record(
  Schema.String,
  Schema.Struct({ functions: ObjectMap }),
);

const matchesInstances = (
  contents: Artifact.Contents,
  schemaIds: typeof SchemaIds.Type,
  app?: unknown,
) => {
  const definitions = Record.fromIterableBy(
    contents.components,
    (component) => component.definitionPath,
  );
  const visit = (
    definition: Definition,
    definitionPath: string,
    componentPath: string,
    instance: unknown,
  ): number => {
    if (!Record.has(schemaIds, componentPath)) {
      return 0;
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
      const path =
        componentPath === "" ? mount.name : `${componentPath}/${mount.name}`;
      const mountedCount = visit(
        definitions[mount.definitionPath].definition,
        mount.definitionPath,
        path,
        children?.[mount.name],
      );
      return mountedCount === 0 ? 0 : count + mountedCount;
    });
  };
  const count = visit(contents.definition, "", "", app);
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
    Record.has(schemaIds, path),
  ) &&
  (indexDiffs === undefined ||
    Array.every(Record.keys(indexDiffs), (path) =>
      Record.has(schemaIds, path),
    ));

/**
 * @internal
 */
export const matchesStart = (
  contents: Artifact.Contents,
  {
    analysis,
    componentDefinitionPackages,
    schemaChange,
    app,
  }: Functions.StartPushResponse,
) => {
  if (
    !Schema.is(Analysis)(analysis) ||
    !Schema.is(ObjectMap)(componentDefinitionPackages) ||
    !Schema.is(Component)(app) ||
    !matchesSchemaChange(contents, schemaChange, app)
  ) {
    return false;
  }
  const matchesDefinition = (definitionPath: string, modules: Modules) => {
    const entries = Array.filter(
      modules,
      ({ role }) => role !== "schema" && role !== "chunk",
    );
    const analyzed = analysis[definitionPath];
    return (
      Record.has(componentDefinitionPackages, definitionPath) &&
      Record.has(analysis, definitionPath) &&
      Record.size(analyzed.functions) === entries.length &&
      Array.every(entries, ({ path }) => Record.has(analyzed.functions, path))
    );
  };
  return (
    Record.size(analysis) === contents.components.length + 1 &&
    Record.size(componentDefinitionPackages) === Record.size(analysis) &&
    matchesDefinition("", contents.modules) &&
    Array.every(contents.components, (component) =>
      matchesDefinition(component.definitionPath, component.modules),
    )
  );
};

const ExistingComponentChange = Schema.Literals(["modify", "remount"]);

/**
 * @internal
 */
export const matchesFinish = (
  {
    schemaChange: { schemaIds, allocatedComponentIds },
    componentDefinitionPackages,
  }: Functions.StartPushResponse,
  { componentDiffs, definitionDiffs }: Functions.FinishPushResponse,
) =>
  Schema.is(SchemaIds)(schemaIds) &&
  Schema.is(ComponentIds)(allocatedComponentIds) &&
  Schema.is(ObjectMap)(componentDefinitionPackages) &&
  Array.every(Record.keys(componentDefinitionPackages), (path) =>
    Record.has(definitionDiffs, path),
  ) &&
  Array.every(
    Record.keys(schemaIds),
    (path) =>
      Record.has(componentDiffs, path) &&
      (Record.has(allocatedComponentIds, path)
        ? componentDiffs[path]?.diffType.type === "create"
        : Schema.is(ExistingComponentChange)(
            componentDiffs[path]?.diffType.type,
          )),
  ) &&
  Array.every(
    Record.keys(componentDiffs),
    (path) =>
      Record.has(schemaIds, path) ||
      componentDiffs[path]?.diffType.type === "unmount",
  );
