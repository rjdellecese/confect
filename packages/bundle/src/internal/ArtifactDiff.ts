import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as DefinitionGraph from "./DefinitionGraph";
import * as String from "effect/String";
import type * as Artifact from "../Artifact";

/**
 * @internal
 */
export const ComponentPath = Schema.String.pipe(
  Schema.brand("@confect/bundle/ComponentPath"),
);

type Contents = Artifact.Contents;
type Definition = Contents["definition"];
type Module = Contents["modules"][number];
type Component = Pick<Contents, "definition" | "modules"> & {
  readonly definitionPath: Artifact.DefinitionPath;
};

const componentsFromContents = (
  contents: Contents,
): ReadonlyArray<Component> => [
  {
    definitionPath: DefinitionGraph.rootPath,
    definition: contents.definition,
    modules: contents.modules,
  },
  ...contents.components,
];

const indexBy = <Value, Key extends string>(
  values: ReadonlyArray<Value>,
  key: (value: Value) => Key,
) =>
  Record.fromEntries(
    Array.map(values, (value) => [key(value), value] as const),
  );

const pairsBy = <Value, Key extends string>(
  previous: ReadonlyArray<Value>,
  next: ReadonlyArray<Value>,
  key: (value: Value) => Key,
) => {
  const previousByKey = indexBy(previous, key);
  const nextByKey = indexBy(next, key);
  const keys = Array.sort(
    Record.keys({ ...previousByKey, ...nextByKey }),
    String.Order,
  );
  return Array.map(keys, (name) =>
    Record.has(nextByKey, name)
      ? {
          key: name,
          previous: Record.has(previousByKey, name)
            ? previousByKey[name]
            : undefined,
          next: nextByKey[name],
        }
      : { key: name, previous: previousByKey[name], next: undefined },
  );
};

const fileChanges = <
  File extends Pick<Definition, "source" | "sourceMap">,
  Metadata,
>(
  previous: File | undefined,
  next: File | undefined,
  metadata: (file: File) => Metadata,
): ReadonlyArray<Artifact.FileChange<Metadata>> => {
  const FileChange = Data.taggedEnum<Artifact.FileChange<Metadata>>();
  if (previous === undefined) {
    return next === undefined
      ? []
      : [FileChange.Added({ next: metadata(next) })];
  }
  if (next === undefined) {
    return [FileChange.Removed({ previous: metadata(previous) })];
  }
  const previousMetadata = metadata(previous);
  const nextMetadata = metadata(next);
  const changed = Array.filter(
    ["source", "sourceMap", "metadata"] as const,
    (field) =>
      field === "metadata"
        ? !Equal.equals(previousMetadata, nextMetadata)
        : previous[field] !== next[field],
  );
  return Array.isReadonlyArrayNonEmpty(changed)
    ? [
        FileChange.Modified({
          previous: previousMetadata,
          next: nextMetadata,
          changed,
        }),
      ]
    : [];
};

const definitionMetadata = ({ dependencies, mounts }: Definition) => ({
  dependencies,
  mounts,
});

const moduleMetadata = (module: Module) => {
  const { role, staticImports, dynamicImports, runtime } = module;
  return runtime === "Node"
    ? {
        role,
        staticImports,
        dynamicImports,
        runtime,
        externalPackages: module.externalPackages,
      }
    : { role, staticImports, dynamicImports, runtime };
};

const SettingChange = Data.taggedEnum<Artifact.SettingChange>();
const settings = (previous: Contents["options"], next: Contents["options"]) =>
  Array.filter(
    [
      SettingChange.convexVersion({
        previous: previous.convexVersion,
        next: next.convexVersion,
      }),
      SettingChange.functionsDirectory({
        previous: previous.functionsDirectory,
        next: next.functionsDirectory,
      }),
      SettingChange.nodeDefaultMemoryMb({
        previous: previous.nodeDefaultMemoryMb,
        next: next.nodeDefaultMemoryMb,
      }),
      SettingChange.nodeVersion({
        previous: previous.nodeVersion,
        next: next.nodeVersion,
      }),
    ],
    (setting) => setting.previous !== setting.next,
  );

const ExternalPackageChange = Data.taggedEnum<Artifact.ExternalPackageChange>();
const externalPackages = (
  previous: Contents["options"],
  next: Contents["options"],
) =>
  Array.flatMap(
    pairsBy(
      previous.externalPackages,
      next.externalPackages,
      (pin) => pin.name,
    ),
    (pair): ReadonlyArray<Artifact.ExternalPackageChange> => {
      if (pair.next === undefined) {
        return [ExternalPackageChange.Removed({ previous: pair.previous })];
      }
      if (pair.previous === undefined) {
        return [ExternalPackageChange.Added({ next: pair.next })];
      }
      return Equal.equals(pair.previous, pair.next)
        ? []
        : [
            ExternalPackageChange.Modified({
              previous: pair.previous,
              next: pair.next,
            }),
          ];
    },
  );

const mountLimit = 1024;
interface Instance {
  readonly componentPath: Artifact.ComponentPath;
  readonly definitionPath: Artifact.DefinitionPath;
}

const expandMounts = (components: ReadonlyArray<Component>) => {
  const byPath = indexBy(components, (component) => component.definitionPath);
  const mounts = (instance: Instance) =>
    byPath[instance.definitionPath].definition.mounts;
  const levels = Array.unfold(
    {
      parents: [
        {
          componentPath: ComponentPath.make(""),
          definitionPath: DefinitionGraph.rootPath,
        },
      ],
      remaining: mountLimit,
    },
    ({ parents, remaining }) => {
      if (parents.length === 0) {
        return Option.none();
      }
      const count = Array.reduce(
        parents,
        0,
        (total, parent) => total + mounts(parent).length,
      );
      if (count > remaining) {
        return Option.some([
          Option.none<ReadonlyArray<Instance>>(),
          { parents: [], remaining: 0 },
        ] as const);
      }
      const children = Array.flatMap(parents, (parent) =>
        Array.map(mounts(parent), ({ name, definitionPath }) => ({
          componentPath: ComponentPath.make(
            parent.componentPath === ""
              ? name
              : `${parent.componentPath}/${name}`,
          ),
          definitionPath,
        })),
      );
      return Option.some([
        Option.some(children),
        { parents: children, remaining: remaining - count },
      ] as const);
    },
  );
  return Option.map(Option.all(levels), Array.flatten);
};

const MountDiff = Data.taggedEnum<Artifact.MountDiff>();
const MountChange = Data.taggedEnum<Artifact.MountChange>();
const mountDiff = (
  previous: ReadonlyArray<Component>,
  next: ReadonlyArray<Component>,
): Artifact.MountDiff => {
  const previousInstances = expandMounts(previous);
  const nextInstances = expandMounts(next);
  if (Option.isNone(previousInstances) || Option.isNone(nextInstances)) {
    return MountDiff.ExpansionLimitExceeded({ limit: mountLimit });
  }
  return MountDiff.Complete({
    changes: Array.flatMap(
      pairsBy(
        previousInstances.value,
        nextInstances.value,
        (instance) => instance.componentPath,
      ),
      (pair): ReadonlyArray<Artifact.MountChange> => {
        if (pair.next === undefined) {
          return [MountChange.Removed(pair.previous)];
        }
        if (pair.previous === undefined) {
          return [MountChange.Added(pair.next)];
        }
        const previousDefinitionPath = pair.previous.definitionPath;
        const nextDefinitionPath = pair.next.definitionPath;
        return previousDefinitionPath === nextDefinitionPath
          ? []
          : [
              MountChange.Retargeted({
                componentPath: pair.key,
                previousDefinitionPath,
                nextDefinitionPath,
              }),
            ];
      },
    ),
  });
};

/**
 * @internal
 */
export const fromArtifacts = (
  previous: Artifact.Artifact,
  next: Artifact.Artifact,
): Artifact.Diff => {
  const previousComponents = componentsFromContents(previous.contents);
  const nextComponents = componentsFromContents(next.contents);
  const pairs = pairsBy(
    previousComponents,
    nextComponents,
    (component) => component.definitionPath,
  );
  return {
    previousDigest: previous.digest,
    nextDigest: next.digest,
    definitions: Array.flatMap(pairs, (pair) =>
      Array.map(
        fileChanges(
          pair.previous?.definition,
          pair.next?.definition,
          definitionMetadata,
        ),
        (change) => ({ definitionPath: pair.key, ...change }),
      ),
    ),
    modules: Array.flatMap(pairs, (pair) =>
      Array.flatMap(
        pairsBy(
          pair.previous?.modules ?? [],
          pair.next?.modules ?? [],
          (module) => module.path,
        ),
        (module) =>
          Array.map(
            fileChanges(module.previous, module.next, moduleMetadata),
            (change) => ({
              definitionPath: pair.key,
              modulePath: module.key,
              ...change,
            }),
          ),
      ),
    ),
    mounts: Array.every(pairs, (pair) =>
      Equal.equals(
        pair.previous?.definition.mounts ?? [],
        pair.next?.definition.mounts ?? [],
      ),
    )
      ? MountDiff.Complete({ changes: [] })
      : mountDiff(previousComponents, nextComponents),
    settings: settings(previous.contents.options, next.contents.options),
    externalPackages: externalPackages(
      previous.contents.options,
      next.contents.options,
    ),
  };
};
