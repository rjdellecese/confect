/**
 * Renders Convex entry points and their private registration and schema modules
 * once, for consumption from disk or a virtual file system.
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Helpers from "./Helpers";
import * as Source from "./Source";
import * as ConvexModule from "./internal/ConvexModule";
import * as RuntimeImports from "./internal/RuntimeImports";

export type { ConvexModule } from "./internal/ConvexModule";
export { NodeDependencyError } from "./internal/RuntimeImports";

const InvalidModulePathErrorTypeId =
  "~@confect/compiler/ConvexModules/InvalidModulePathError";
/**
 * A group would create a reserved Convex path, an invalid module name or an
 * isolate module in the Node-only `actions/` directory.
 *
 * @category Errors
 */
export class InvalidModulePathError extends Schema.TaggedError<InvalidModulePathError>()(
  "InvalidModulePathError",
  { groupSpec: Source.Spec, groupName: Schema.String, reason: Schema.String },
) {
  readonly [InvalidModulePathErrorTypeId] = InvalidModulePathErrorTypeId;
  static is(value: unknown): value is InvalidModulePathError {
    return Predicate.hasProperty(value, InvalidModulePathErrorTypeId);
  }
  override get message() {
    return `${this.groupSpec.absoluteFilePath}: Cannot register ${this.groupName}: ${this.reason}`;
  }
}

const InvalidFunctionNameErrorTypeId =
  "~@confect/compiler/ConvexModules/InvalidFunctionNameError";
/**
 * A function name cannot identify a Convex export.
 *
 * @category Errors
 */
export class InvalidFunctionNameError extends Schema.TaggedError<InvalidFunctionNameError>()(
  "InvalidFunctionNameError",
  { groupSpec: Source.Spec, functionName: Schema.String },
) {
  readonly [InvalidFunctionNameErrorTypeId] = InvalidFunctionNameErrorTypeId;
  static is(value: unknown): value is InvalidFunctionNameError {
    return Predicate.hasProperty(value, InvalidFunctionNameErrorTypeId);
  }
  override get message() {
    return `${this.groupSpec.absoluteFilePath}: Invalid Convex function name "${this.functionName}": expected at most 64 letters, digits or underscores, including a letter or digit.`;
  }
}

const ThenExportErrorTypeId =
  "~@confect/compiler/ConvexModules/ThenExportError";
/**
 * A function named `then` would make the module namespace a thenable. Dynamic
 * imports would invoke the registered function instead of returning the
 * module.
 *
 * @category Errors
 */
export class ThenExportError extends Schema.TaggedError<ThenExportError>()(
  "ThenExportError",
  { groupSpec: Source.Spec },
) {
  readonly [ThenExportErrorTypeId] = ThenExportErrorTypeId;
  static is(value: unknown): value is ThenExportError {
    return Predicate.hasProperty(value, ThenExportErrorTypeId);
  }
  override get message() {
    return `${this.groupSpec.absoluteFilePath}: Rename the function "then". Dynamic imports would call it instead of returning the module.`;
  }
}

const ContextReuseCollisionErrorTypeId =
  "~@confect/compiler/ConvexModules/ContextReuseCollisionError";
/**
 * A group opted into context reuse and also declares a function named
 * `experimental_reuseContext`. Both would use the same export.
 *
 * @category Errors
 */
export class ContextReuseCollisionError extends Schema.TaggedError<ContextReuseCollisionError>()(
  "ContextReuseCollisionError",
  { groupSpec: Source.Spec },
) {
  readonly [ContextReuseCollisionErrorTypeId] =
    ContextReuseCollisionErrorTypeId;
  static is(value: unknown): value is ContextReuseCollisionError {
    return Predicate.hasProperty(value, ContextReuseCollisionErrorTypeId);
  }
  override get message() {
    return `${this.groupSpec.absoluteFilePath}: Rename the experimental_reuseContext function or disable context reuse for this group.`;
  }
}

const OutputCollisionErrorTypeId =
  "~@confect/compiler/ConvexModules/OutputCollisionError";
/**
 * The generated files would overwrite each other on a case-insensitive file
 * system.
 *
 * @category Errors
 */
export class OutputCollisionError extends Schema.TaggedError<OutputCollisionError>()(
  "OutputCollisionError",
  { firstFilePath: Schema.String, secondFilePath: Schema.String },
) {
  readonly [OutputCollisionErrorTypeId] = OutputCollisionErrorTypeId;
  static is(value: unknown): value is OutputCollisionError {
    return Predicate.hasProperty(value, OutputCollisionErrorTypeId);
  }
  override get message() {
    return `Generated paths collide: ${this.firstFilePath} and ${this.secondFilePath}. Rename one of the declarations.`;
  }
}

const ComponentOwnershipErrorTypeId =
  "~@confect/compiler/ConvexModules/ComponentOwnershipError";
/**
 * A nested component owns a directory needed by a root group.
 *
 * @category Errors
 */
export class ComponentOwnershipError extends Schema.TaggedError<ComponentOwnershipError>()(
  "ComponentOwnershipError",
  { groupSpec: Source.Spec, componentDefinitionPath: Schema.String },
) {
  readonly [ComponentOwnershipErrorTypeId] = ComponentOwnershipErrorTypeId;
  static is(value: unknown): value is ComponentOwnershipError {
    return Predicate.hasProperty(value, ComponentOwnershipErrorTypeId);
  }
  override get message() {
    return `${this.groupSpec.absoluteFilePath}: Move this root group outside the component defined by ${this.componentDefinitionPath}.`;
  }
}

class ConvexModulesProto {
  declare private readonly renderedConvexModules: void;
}

/**
 * The root app's deployment modules, the matching Confect helpers and their
 * combined watch paths. `actionOnlySpecsWithContextReuse` lists opted-in
 * action-only Specs to warn about. Mounted components are references, not child
 * bundles.
 *
 * @category Models
 */
export interface ConvexModules extends ConvexModulesProto {
  readonly helpers: Helpers.Helpers;
  readonly modules: ReadonlyArray<ConvexModule.ConvexModule>;
  readonly dependencyPaths: ReadonlyArray<string>;
  readonly actionOnlySpecsWithContextReuse: ReadonlyArray<
    typeof Source.Spec.Type
  >;
}

/**
 * Failures from validating deployment names, dependencies and ownership.
 *
 * @category Errors
 */
export type RenderError =
  | InvalidModulePathError
  | InvalidFunctionNameError
  | ThenExportError
  | ContextReuseCollisionError
  | OutputCollisionError
  | ComponentOwnershipError
  | RuntimeImports.NodeDependencyError
  | Helpers.ModuleReadError;

const validIdentifier = /^(?!_+$)[a-zA-Z_][a-zA-Z0-9_]{0,63}$/u;

const render = (validatedHelpers: Helpers.ValidatedHelpers, path: Path.Path) =>
  Result.gen(function* () {
    const { helpers, evaluation, runtimeImports } = validatedHelpers;
    const { project } = helpers;
    const specDeclarations = Array.filter(
      evaluation.declarations,
      (declaration) => declaration.role === "spec",
    );
    const groupsWithDeclarations = Array.zipWith(
      project.groups,
      specDeclarations,
      (group, specDeclaration) => ({
        group,
        specDeclaration,
      }),
    );
    const nonEmptyGroups = Array.filter(
      groupsWithDeclarations,
      ({ specDeclaration }) => specDeclaration.functionDeclarations.length > 0,
    );
    for (const {
      group: { groupName, groupSpec },
      specDeclaration,
    } of nonEmptyGroups) {
      const invalidPath = (reason: string) =>
        Result.fail(
          InvalidModulePathError.make({ groupSpec, groupName, reason }),
        );
      const segments = String.split(groupName, "/");
      if (
        Array.lastNonEmpty(segments).length + ".js".length > 64 ||
        Array.some(segments, (segment) => !validIdentifier.test(segment))
      ) {
        return yield* invalidPath(
          "use letters, digits and underscores, including a letter or digit, and at most 64 characters per segment including the .js extension",
        );
      }
      if (
        /^(?:_deps|_system|actions\/_deps)$/u.test(groupName) ||
        /^(?:_deps|_system|_generated|node_modules|actions\/_deps)\//iu.test(
          groupName,
        ) ||
        /^(?:schema|http|crons)$/iu.test(groupName)
      ) {
        return yield* invalidPath("reserved Convex module path");
      }
      if (
        specDeclaration.runtime === "Convex" &&
        String.startsWith(groupName, "actions/")
      ) {
        return yield* invalidPath(
          "Convex requires Node actions in actions/. Move this isolate group to another directory",
        );
      }
      for (const { functionName } of specDeclaration.functionDeclarations) {
        if (functionName === "then") {
          return yield* Result.fail(ThenExportError.make({ groupSpec }));
        }
        if (!validIdentifier.test(functionName)) {
          return yield* Result.fail(
            InvalidFunctionNameError.make({ groupSpec, functionName }),
          );
        }
        if (
          specDeclaration.reuseContext &&
          functionName === "experimental_reuseContext"
        ) {
          return yield* Result.fail(
            ContextReuseCollisionError.make({ groupSpec }),
          );
        }
      }
    }
    const modules = [
      ...ConvexModule.schemaModules(project, path),
      ...ConvexModule.optionalEntryModules(project, path),
      ...Array.flatMap(nonEmptyGroups, ({ group, specDeclaration }) =>
        ConvexModule.groupModules(project, path, group, specDeclaration),
      ),
    ];
    const filesByPortablePath = Array.groupBy(
      [...helpers.modules, ...modules],
      ({ logicalModulePath }) => String.toLowerCase(logicalModulePath),
    );
    for (const [first, second] of Record.values(filesByPortablePath)) {
      if (second !== undefined) {
        return yield* Result.fail(
          OutputCollisionError.make({
            firstFilePath: first.absoluteFilePath,
            secondFilePath: second.absoluteFilePath,
          }),
        );
      }
    }
    yield* RuntimeImports.checkIsolate(
      runtimeImports,
      [
        ...Array.map(
          project.tables,
          ({ tableSource }) => tableSource.absoluteFilePath,
        ),
        ...Array.flatMap(modules, (module) =>
          module.runtime === "Convex"
            ? Array.flatMap(module.imports, (entry) =>
                entry.kind === "application" && !entry.typeOnly
                  ? [entry.origin.absoluteFilePath]
                  : [],
              )
            : [],
        ),
      ],
      [
        ...Array.flatMap(groupsWithDeclarations, ({ group, specDeclaration }) =>
          specDeclaration.runtime === "Node"
            ? [group.groupImpl.absoluteFilePath]
            : [],
        ),
        ...Array.flatMap(project.optionalEntrySources, (source) =>
          source.role === "dependencies.nodeAction"
            ? [source.absoluteFilePath]
            : [],
        ),
      ],
    );
    const componentBoundaryCandidates = Array.flatMap(
      nonEmptyGroups,
      ({ group: { groupSpec, groupName } }) => {
        const segments = Array.initNonEmpty(String.split(groupName, "/"));
        return Array.flatMap(segments, (_, index) =>
          Array.map(["convex.config.ts", "convex.config.js"], (fileName) => ({
            groupSpec,
            componentDefinitionPath: path.join(
              project.functionsDirectory,
              ...Array.take(segments, index + 1),
              fileName,
            ),
          })),
        );
      },
    );
    return {
      modules,
      componentBoundaryCandidates: Array.dedupeWith(
        componentBoundaryCandidates,
        (left, right) =>
          left.componentDefinitionPath === right.componentDefinitionPath,
      ),
      actionOnlySpecsWithContextReuse: Array.flatMap(
        nonEmptyGroups,
        ({ group, specDeclaration }) =>
          specDeclaration.reuseContext &&
          Array.every(
            specDeclaration.functionDeclarations,
            ({ functionType }) => functionType === "action",
          )
            ? [group.groupSpec]
            : [],
      ),
    };
  });

/**
 * Renders deployment sources from a project's validated helpers. Each nonempty
 * group gets its own registry and named Convex exports. The group's Spec
 * selects its runtime, independent of the build host and parent groups.
 *
 * **Example** (Inspect entry points without writing generated files)
 *
 * ```ts
 * import { ConvexModules, Helpers, Project } from "@confect/compiler";
 * import * as Effect from "effect/Effect";
 *
 * const modules = Effect.gen(function* () {
 *   const project = yield* Project.discover(".");
 *   const helpers = yield* Helpers.fromProject(project);
 *   const validatedHelpers = yield* Helpers.validate(helpers);
 *   return yield* ConvexModules.fromValidatedHelpers(validatedHelpers);
 * });
 * ```
 *
 * **Gotchas**
 *
 * Checks nested component boundaries on disk, but does not write files,
 * inventory hand-written modules, typecheck or bundle packages. Runtime checks
 * cover known Node imports in the local graph, not arbitrary package
 * internals.
 *
 * @category Constructors
 */
export const fromValidatedHelpers: (
  validatedHelpers: Helpers.ValidatedHelpers,
) => Effect.Effect<
  ConvexModules,
  RenderError,
  FileSystem.FileSystem | Path.Path
> = Effect.fn("ConvexModules.fromValidatedHelpers")(function* (
  validatedHelpers: Helpers.ValidatedHelpers,
) {
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const {
    modules,
    componentBoundaryCandidates,
    actionOnlySpecsWithContextReuse,
  } = yield* Effect.fromResult(render(validatedHelpers, path));
  for (const candidate of componentBoundaryCandidates) {
    const { componentDefinitionPath } = candidate;
    const exists = yield* fileSystem.exists(componentDefinitionPath).pipe(
      Effect.mapError((cause) =>
        Helpers.ModuleReadError.make({
          absoluteFilePath: componentDefinitionPath,
          cause: cause.message,
        }),
      ),
    );
    if (exists) {
      return yield* ComponentOwnershipError.make(candidate);
    }
  }
  return Object.assign(new ConvexModulesProto(), {
    helpers: validatedHelpers.helpers,
    modules,
    actionOnlySpecsWithContextReuse,
    dependencyPaths: Array.sort(
      Array.dedupe([
        ...validatedHelpers.dependencyPaths,
        ...Array.map(
          componentBoundaryCandidates,
          ({ componentDefinitionPath }) => componentDefinitionPath,
        ),
      ]),
      String.Order,
    ),
  });
});
