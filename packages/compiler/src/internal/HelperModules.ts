import * as Array from "effect/Array";
import * as Match from "effect/Match";
import type * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as String from "effect/String";
import type * as Project from "../Project";
import * as Source from "../Source";
import * as ModulePath from "./ModulePath";
import type * as WatchBatch from "./WatchBatch";

const idSource = `import * as GenericId from "@confect/core/GenericId";
import type { SystemTableNames } from "convex/server";
import type tableNames from "./tableNames";

/** Application table names, excluding system tables. */
export type TableNames = (typeof tableNames)[number];
/** Document ID branded with its application or system table name. */
export type Id<TableName extends TableNames | SystemTableNames> = GenericId.GenericId<TableName>;
/** Creates an ID schema without loading a table or checking document existence. */
export const Id = <const TableName extends TableNames | SystemTableNames>(tableName: TableName) =>
  GenericId.GenericId(tableName);`;

const refsSource = `import * as Refs from "@confect/core/Refs";
import spec from "./spec";

/** Public and internal function references. Visibility is enforced by Convex. */
const refs: Refs.FromSpec<typeof spec> = Refs.make(spec);
export default refs;`;

const schemaSource = (
  tables: Project.Project["tables"],
) => `import * as DatabaseSchema from "@confect/server/DatabaseSchema";
${Array.join(
  Array.map(
    tables,
    ({ tableName }, index) =>
      `import table${index} from "./tables/${tableName}";`,
  ),
  "\n",
)}

/** All table handles. Import as a type, or import an individual handle at runtime. */
const schema: DatabaseSchema.DatabaseSchema<{
${Array.join(
  Array.map(
    tables,
    ({ tableName }, index) => `  readonly ${tableName}: typeof table${index};`,
  ),
  "\n",
)}
}> = DatabaseSchema.make({
${Array.join(
  Array.map(tables, ({ tableName }, index) => `  ${tableName}: table${index},`),
  "\n",
)}
});
export default schema;`;

/**
 * @internal
 */
export const documentAlias = (tableName: Source.TableName) =>
  `${Array.join(Array.map(String.split(tableName, "_"), String.capitalize), "")}Doc`;

const docsSource = (tables: Project.Project["tables"]) => `${
  tables.length === 0
    ? ""
    : `import type * as Document from "@confect/server/Document";
import type schema from "./schema";
`
}
${Array.join(
  Array.map(
    tables,
    ({
      tableName,
    }) => `/** Decoded document from ${tableName}, including its system fields. */
export type ${documentAlias(tableName)} = Document.Document<typeof schema, "${tableName}">;`,
  ),
  "\n",
)}

/** Decoded application documents indexed by table name. */
export interface Docs {
${Array.join(
  Array.map(
    tables,
    ({ tableName }) => `  ${tableName}: ${documentAlias(tableName)};`,
  ),
  "\n",
)}
}`;

const directServiceTagNames = [
  "Auth",
  "MutationAuth",
  "ExecutionMetadata",
  "RequestMetadata",
  "TransactionMetadata",
  "Scheduler",
  "Storage",
  "StorageReader",
  "StorageWriter",
  "StorageActionWriter",
  "QueryTransactionContext",
  "MutationTransactionContext",
  "QueryRunner",
  "MutationRunner",
  "ActionRunner",
];
const databaseModel = "DataModel.FromDatabaseSchema<typeof schema>";
const convexDataModel = `DataModel.ToConvexDataModel<${databaseModel}>`;
const typeArgumentsByServiceTag = {
  DatabaseReader: "typeof schema, Docs",
  DatabaseWriter: "typeof schema, Docs",
  DocumentIds: "typeof schema",
  VectorSearch: databaseModel,
  QueryCtx: convexDataModel,
  MutationCtx: convexDataModel,
  ActionCtx: convexDataModel,
};
const servicesSource = `import type * as DataModel from "@confect/server/DataModel";
import type { Docs } from "./docs";
import type schema from "./schema";
${Array.join(
  Array.map(
    [...directServiceTagNames, ...Record.keys(typeArgumentsByServiceTag)],
    (serviceTagName) =>
      `import * as ${serviceTagName}Module from "@confect/server/${serviceTagName}";`,
  ),
  "\n",
)}

${Array.join(
  [
    ...Array.map(
      directServiceTagNames,
      (serviceTagName) => `/** Service tag for ${serviceTagName}. */
export const ${serviceTagName} = ${serviceTagName}Module.${serviceTagName};
/** Effect requirement for ${serviceTagName}. */
export type ${serviceTagName} = typeof ${serviceTagName}.Identifier;`,
    ),
    ...Array.map(
      Record.toEntries(typeArgumentsByServiceTag),
      ([
        serviceTagName,
        typeArguments,
      ]) => `/** Service tag for ${serviceTagName} specialized to this database. */
export const ${serviceTagName}: ${serviceTagName}Module.${serviceTagName}Tag<${typeArguments}> = ${serviceTagName}Module.${serviceTagName}<${typeArguments}>();
/** Effect requirement for ${serviceTagName}. */
export type ${serviceTagName} = typeof ${serviceTagName}.Identifier;`,
    ),
  ],
  "\n",
)}`;

const serverSource = (
  entrySources: Project.Project["optionalEntrySources"],
) => {
  const hasGlobalDependencies = Array.some(
    entrySources,
    ({ role }) => role === "dependencies",
  );
  const functionDependencyKeys = Array.flatMap(entrySources, ({ role }) =>
    String.startsWith(role, "dependencies.")
      ? [String.slice(role, "dependencies.".length)]
      : [],
  );
  const hasDependencies =
    hasGlobalDependencies || functionDependencyKeys.length > 0;
  const byFunctionType = `{ ${Array.join(
    Array.map(
      functionDependencyKeys,
      (dependencyKey) =>
        `readonly ${dependencyKey}: typeof ${dependencyKey}Dependencies;`,
    ),
    " ",
  )} }`;
  return `import * as FunctionBuilder from "@confect/server/FunctionImpl";
import * as MiddlewareBuilder from "@confect/server/MiddlewareImpl";
import type schema from "./schema";
${
  hasDependencies
    ? `import * as GroupBuilder from "@confect/server/GroupImpl";
${hasGlobalDependencies ? `import type globalDependencies from "../dependencies";` : ""}
${Array.join(
  Array.map(
    functionDependencyKeys,
    (dependencyKey) =>
      `import type ${dependencyKey}Dependencies from "../dependencies.${dependencyKey}";`,
  ),
  "\n",
)}
/** Builds and finalizes a group with its shared root services. */
export const GroupImpl = GroupBuilder.builder<${hasGlobalDependencies ? "typeof globalDependencies" : "never"}, ${byFunctionType}>();`
    : `export * as GroupImpl from "@confect/server/GroupImpl";`
}
/** Builds function layers with services for their function type. */
export const FunctionImpl = FunctionBuilder.builder<typeof schema${functionDependencyKeys.length === 0 ? "" : `, ${byFunctionType}`}>();
/** Builds middleware layers for this database. */
export const MiddlewareImpl = MiddlewareBuilder.builder<typeof schema>();`;
};

interface GroupBranch {
  readonly segments: Array.NonEmptyReadonlyArray<string>;
  readonly binding: string;
}
interface NamedGroup {
  readonly name: string;
  readonly groupType: string;
  readonly groupValue: string;
}
const groupRecord = (groups: ReadonlyArray<NamedGroup>) =>
  `{\n${Array.join(
    Array.map(
      groups,
      ({ name, groupValue }) => `  ["${name}"]: ${groupValue},`,
    ),
    "\n",
  )}\n}`;

const namedGroups = (
  branches: ReadonlyArray<GroupBranch>,
): ReadonlyArray<NamedGroup> =>
  Array.map(
    Record.toEntries(Array.groupBy(branches, ({ segments }) => segments[0])),
    ([name, descendants]) => {
      const parent = Array.findFirst(
        descendants,
        ({ segments }) => segments.length === 1,
      );
      const children = namedGroups(
        Array.flatMap(descendants, ({ segments, binding }) => {
          const remainingSegments = Array.tailNonEmpty(segments);
          return Array.isArrayNonEmpty(remainingSegments)
            ? [{ segments: remainingSegments, binding }]
            : [];
        }),
      );
      const childTypes = Array.join(
        Array.map(children, ({ groupType }) => groupType),
        " | ",
      );
      const { parentValue, groupType } = Match.valueTags(parent, {
        None: () => ({
          parentValue: "GroupSpec.make()",
          groupType: `GroupSpec.GroupSpec<"Convex", "${name}", never, ${childTypes}>`,
        }),
        Some: ({ value: { binding } }) => ({
          parentValue: binding,
          groupType:
            children.length === 0
              ? `typeof ${binding}`
              : `GroupSpec.AddGroups<typeof ${binding}, ${childTypes}>`,
        }),
      });
      return {
        name,
        groupType: `GroupSpec.NamedAt<${groupType}, "${name}">`,
        groupValue:
          children.length === 0
            ? parentValue
            : `GroupSpec.addGroupsAt(${parentValue}, ${groupRecord(children)})`,
      };
    },
  );

const specSource = (groups: WatchBatch.Declarations["groups"]) => {
  const branches = Array.map(groups, ({ groupName }, index) => ({
    groupName,
    binding: `group${index}`,
    segments: String.split(groupName, "/"),
  }));
  const roots = namedGroups(branches);
  return `import * as Spec from "@confect/core/Spec";
${groups.length === 0 ? "" : `import * as GroupSpec from "@confect/core/GroupSpec";`}
${Array.join(
  Array.map(
    branches,
    ({ groupName, binding }) =>
      `import ${binding} from "../${groupName}.spec";`,
  ),
  "\n",
)}

/** The complete application contract without implementations or eager codecs. */
const spec = Spec.fromGroups(${groupRecord(roots)}) as Spec.Spec<{
${Array.join(
  Array.map(
    roots,
    ({ name, groupType }) => `  readonly ${name}: ${groupType};`,
  ),
  "\n",
)}
}>;
export default spec;`;
};

const componentsSource = (
  mounts: ReadonlyArray<{
    readonly name: string;
    readonly typeSpecifier: Source.ModuleSpecifier | undefined;
  }>,
) =>
  `import { componentsGeneric } from "convex/server";

/** Function references indexed by direct mount name. */
export type Components = {
${Array.join(
  Array.map(mounts, ({ name, typeSpecifier }) => {
    const componentType = Match.value(typeSpecifier).pipe(
      Match.when(
        undefined,
        () => "ReturnType<typeof componentsGeneric>[string]",
      ),
      Match.when(
        Match.defined,
        (specifier) =>
          `import(${ModulePath.literal(specifier)}).ComponentApi<"${name}">`,
      ),
      Match.exhaustive,
    );
    return `  "${name}": ${componentType};`;
  }),
  "\n",
)}
};
const references: unknown = componentsGeneric();
/** Runtime references to the app's direct component mounts. */
export const components = references as Components;`;

/**
 * @internal
 */
export const fromProject = (
  project: WatchBatch.Declarations,
  path: Path.Path,
  mounts: Parameters<typeof componentsSource>[0],
) => {
  const helperDirectory = path.join(project.confectDirectory, "_generated");
  const helperModule = (
    fileName: string,
    sourceText: string,
    runtimeApplicationImports: ReadonlyArray<Source.Inspectable> = [],
  ) => {
    const absoluteFilePath = Source.FileSystemPath.make(
      path.join(helperDirectory, fileName),
    );
    return {
      absoluteFilePath,
      logicalModulePath: Source.LogicalModulePath.make(
        Array.join(
          String.split(
            path.relative(project.packageRoot, absoluteFilePath),
            path.sep,
          ),
          "/",
        ),
      ),
      sourceText: Source.SourceText.make(`${sourceText}\n`),
      runtimeApplicationImports,
    };
  };
  return [
    helperModule(
      "tableNames.ts",
      `export default [${Array.join(
        Array.map(project.tables, ({ tableName }) => `"${tableName}"`),
        ", ",
      )}] as const;`,
    ),
    helperModule("id.ts", idSource),
    ...Array.map(project.tables, ({ tableName, tableSource }) =>
      helperModule(
        `tables/${tableName}.ts`,
        `import definition from ${ModulePath.literal(String.slice(Array.join(String.split(path.relative(path.join(helperDirectory, "tables"), tableSource.absoluteFilePath), path.sep), "/"), 0, -3))};
/** Lazy table handle for ${tableName}. */
export default definition("${tableName}");`,
        [tableSource],
      ),
    ),
    helperModule("components.ts", componentsSource(mounts)),
    helperModule("schema.ts", schemaSource(project.tables)),
    helperModule("docs.ts", docsSource(project.tables)),
    helperModule(
      "spec.ts",
      specSource(project.groups),
      Array.map(project.groups, (group) => group.groupSpec),
    ),
    helperModule("refs.ts", refsSource),
    helperModule("services.ts", servicesSource),
    helperModule("server.ts", serverSource(project.optionalEntrySources)),
  ];
};
