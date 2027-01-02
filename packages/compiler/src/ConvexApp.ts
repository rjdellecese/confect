/**
 * Translates a validated Confect program into a checked Convex root app. No
 * filesystem access, evaluation or TypeScript rendering is needed here.
 */
import * as Array from "effect/Array";
import * as HashSet from "effect/HashSet";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type * as ConfectApp from "./ConfectApp";
import * as Source from "./Source";
import * as ConvexModule from "./internal/ConvexModule";
import * as RuntimeImports from "./internal/RuntimeImports";

export type {
  ConvexModule,
  FileOrigin,
  ModuleOrigin,
} from "./internal/ConvexModule";
export { NodeDependencyError } from "./internal/RuntimeImports";

const InvalidModulePathErrorTypeId =
  "~@confect/compiler/ConvexApp/InvalidModulePathError";
/**
 * A group would create a reserved Convex path, an invalid module name or an
 * isolate module in the Node-only `actions/` directory.
 *
 * @category Errors
 */
export class InvalidModulePathError extends Schema.TaggedError<InvalidModulePathError>()(
  "InvalidModulePathError",
  {
    groupSpec: Source.Spec,
    groupName: Source.GroupName,
    reason: Schema.String,
  },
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
  "~@confect/compiler/ConvexApp/InvalidFunctionNameError";
/**
 * A function name cannot identify a Convex export.
 *
 * @category Errors
 */
export class InvalidFunctionNameError extends Schema.TaggedError<InvalidFunctionNameError>()(
  "InvalidFunctionNameError",
  { groupSpec: Source.Spec, functionName: Source.FunctionName },
) {
  readonly [InvalidFunctionNameErrorTypeId] = InvalidFunctionNameErrorTypeId;
  static is(value: unknown): value is InvalidFunctionNameError {
    return Predicate.hasProperty(value, InvalidFunctionNameErrorTypeId);
  }
  override get message() {
    return `${this.groupSpec.absoluteFilePath}: Invalid Convex function name "${this.functionName}": expected at most 64 letters, digits or underscores, including a letter or digit.`;
  }
}

const ThenExportErrorTypeId = "~@confect/compiler/ConvexApp/ThenExportError";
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
  "~@confect/compiler/ConvexApp/ContextReuseCollisionError";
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
  "~@confect/compiler/ConvexApp/OutputCollisionError";
/**
 * The generated files would overwrite each other on a case-insensitive file
 * system.
 *
 * @category Errors
 */
export class OutputCollisionError extends Schema.TaggedError<OutputCollisionError>()(
  "OutputCollisionError",
  {
    firstFilePath: Source.FileSystemPath,
    secondFilePath: Source.FileSystemPath,
  },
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
  "~@confect/compiler/ConvexApp/ComponentOwnershipError";
/**
 * A nested component owns a directory needed by a root group.
 *
 * @category Errors
 */
export class ComponentOwnershipError extends Schema.TaggedError<ComponentOwnershipError>()(
  "ComponentOwnershipError",
  { groupSpec: Source.Spec, componentDefinitionPath: Source.FileSystemPath },
) {
  readonly [ComponentOwnershipErrorTypeId] = ComponentOwnershipErrorTypeId;
  static is(value: unknown): value is ComponentOwnershipError {
    return Predicate.hasProperty(value, ComponentOwnershipErrorTypeId);
  }
  override get message() {
    return `${this.groupSpec.absoluteFilePath}: Move this root group outside the component defined by ${this.componentDefinitionPath}.`;
  }
}

const IncompatibleOutputRootsErrorTypeId =
  "~@confect/compiler/ConvexApp/IncompatibleOutputRootsError";
/**
 * Linked directories change the relative path from Convex entry points to
 * Confect modules. The same imports cannot serve disk and virtual consumers.
 *
 * @category Errors
 */
export class IncompatibleOutputRootsError extends Schema.TaggedError<IncompatibleOutputRootsError>()(
  "IncompatibleOutputRootsError",
  {
    physicalFunctionsDirectory: Source.FunctionsDirectory,
    physicalConfectDirectory: Source.ConfectDirectory,
  },
) {
  readonly [IncompatibleOutputRootsErrorTypeId] =
    IncompatibleOutputRootsErrorTypeId;
  static is(value: unknown): value is IncompatibleOutputRootsError {
    return Predicate.hasProperty(value, IncompatibleOutputRootsErrorTypeId);
  }
  override get message() {
    return `Expected ${this.physicalConfectDirectory} to be a sibling named confect next to ${this.physicalFunctionsDirectory}. Link their common parent instead of moving one root.`;
  }
}

class ConvexAppProto {
  declare protected readonly checkedConvexApp: void;
}

/**
 * The checked root schema, registrations and entry points, with the
 * corresponding bootstrap helpers and watch inputs. Direct mounts refer to
 * component definitions, not child bundles. Use
 * `actionOnlySpecsWithContextReuse` to warn about ineffective context reuse.
 *
 * @category Models
 */
export interface ConvexApp extends ConvexAppProto {
  /**
   * @internal
   */
  readonly path: ConfectApp.ConfectApp["path"];
  /**
   * @internal
   */
  readonly outputDirectories: ConvexModule.OutputDirectories;
  /**
   * @internal
   */
  readonly runtimeImports: RuntimeImports.RuntimeImports;
  /**
   * @internal
   */
  readonly nodeSourcePaths: HashSet.HashSet<Source.FileSystemPath>;
  readonly modules: ReadonlyArray<ConvexModule.ConvexModule>;
  readonly applicationDefinitionSource: ConfectApp.ConfectApp["applicationDefinitionSource"];
  readonly componentMounts: ConfectApp.ConfectApp["componentMounts"];
  readonly helperModules: ConfectApp.ConfectApp["helperModules"];
  readonly dependencyPaths: ReadonlyArray<Source.FileSystemPath>;
  readonly actionOnlySpecsWithContextReuse: ReadonlyArray<
    typeof Source.Spec.Type
  >;
}

/**
 * Failures from validating deployment names, dependencies and ownership.
 *
 * @category Errors
 */
export type PlanningError =
  | InvalidModulePathError
  | InvalidFunctionNameError
  | ThenExportError
  | ContextReuseCollisionError
  | OutputCollisionError
  | ComponentOwnershipError
  | IncompatibleOutputRootsError
  | RuntimeImports.NodeDependencyError;

const validIdentifier = /^(?!_+$)[a-zA-Z_][a-zA-Z0-9_]{0,63}$/u;

/**
 * Plans root modules and validates Convex identities, ownership and runtime
 * boundaries against the facts collected when loading the app. Each nonempty
 * group gets one registry and one entry point, independent of parent groups.
 *
 * **Example** (Inspect planned exports without rendering TypeScript)
 *
 * ```ts
 * import { ConfectApp, ConvexApp } from "@confect/compiler";
 * import * as Array from "effect/Array";
 * import * as Result from "effect/Result";
 *
 * const functionEntries = (confectApp: ConfectApp.ConfectApp) =>
 *   Result.map(ConvexApp.fromConfectApp(confectApp), ({ modules }) =>
 *     Array.filter(modules, (module) => module.role === "functions"),
 *   );
 * ```
 *
 * **Gotchas**
 *
 * Isolation checks follow local runtime imports and recognized Node-only
 * dependencies. They do not inspect arbitrary package internals. Collision
 * checks cover generated modules, not existing hand-written files.
 *
 * @category Constructors
 */
export const fromConfectApp = (
  confectApp: ConfectApp.ConfectApp,
): Result.Result<ConvexApp, PlanningError> =>
  Result.gen(function* () {
    const { path, physicalFunctionsDirectory, physicalConfectDirectory } =
      confectApp;
    if (
      path.relative(physicalFunctionsDirectory, physicalConfectDirectory) !==
      path.relative(confectApp.functionsDirectory, confectApp.confectDirectory)
    ) {
      return yield* Result.fail(
        IncompatibleOutputRootsError.make({
          physicalFunctionsDirectory,
          physicalConfectDirectory,
        }),
      );
    }
    const modules = [
      ...ConvexModule.configModules(confectApp),
      ...ConvexModule.schemaModules(confectApp),
      ...ConvexModule.optionalEntryModules(confectApp),
      ...Array.flatMap(confectApp.groups, (group) =>
        ConvexModule.groupModules(confectApp, group),
      ),
    ];
    const registrations = Array.filter(
      modules,
      (module) => module.role === "registration",
    );
    for (const {
      groupName,
      groupSpec,
      runtime,
      functionDeclarations,
      reuseContext,
    } of registrations) {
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
      if (runtime === "Convex" && String.startsWith(groupName, "actions/")) {
        return yield* invalidPath(
          "Convex requires Node actions in actions/. Move this isolate group to another directory",
        );
      }
      for (const { functionName } of functionDeclarations) {
        if (functionName === "then") {
          return yield* Result.fail(ThenExportError.make({ groupSpec }));
        }
        if (!validIdentifier.test(functionName)) {
          return yield* Result.fail(
            InvalidFunctionNameError.make({ groupSpec, functionName }),
          );
        }
        if (reuseContext && functionName === "experimental_reuseContext") {
          return yield* Result.fail(
            ContextReuseCollisionError.make({ groupSpec }),
          );
        }
      }
    }
    const filesByPortablePath = Array.groupBy(
      [...confectApp.helperModules, ...modules],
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
    const nodeSourcePaths = HashSet.fromIterable(
      Array.map(
        [
          ...Array.flatMap(confectApp.groups, ({ runtime, groupImpl }) =>
            runtime === "Node" ? [groupImpl.absoluteFilePath] : [],
          ),
          ...Array.flatMap(confectApp.dependencyProviders, (source) =>
            source.role === "dependencies.nodeAction"
              ? [source.absoluteFilePath]
              : [],
          ),
        ],
        (sourcePath) =>
          confectApp.runtimeImports.physicalPathBySourcePath[sourcePath],
      ),
    );
    yield* RuntimeImports.checkIsolate(
      confectApp.runtimeImports,
      Array.flatMap(modules, ConvexModule.isolateRootPaths),
      nodeSourcePaths,
    );
    const [boundary] = confectApp.componentBoundaries;
    if (boundary !== undefined) {
      return yield* Result.fail(ComponentOwnershipError.make(boundary));
    }
    return Object.assign(new ConvexAppProto(), {
      path: confectApp.path,
      runtimeImports: confectApp.runtimeImports,
      nodeSourcePaths,
      outputDirectories: {
        packageRoot: confectApp.packageRoot,
        confectDirectory: confectApp.confectDirectory,
        functionsDirectory: confectApp.functionsDirectory,
        physicalConfectDirectory,
        physicalFunctionsDirectory,
      },
      modules,
      applicationDefinitionSource: confectApp.applicationDefinitionSource,
      componentMounts: confectApp.componentMounts,
      helperModules: confectApp.helperModules,
      dependencyPaths: confectApp.dependencyPaths,
      actionOnlySpecsWithContextReuse: Array.flatMap(
        registrations,
        ({ groupSpec, reuseContext, functionDeclarations }) =>
          reuseContext &&
          Array.every(
            functionDeclarations,
            ({ functionType }) => functionType === "action",
          )
            ? [groupSpec]
            : [],
      ),
    });
  });
