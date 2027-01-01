import { Test } from "effect/testing";
import type { BuildError } from "@confect/cli/BuildError";
import type * as CodegenError from "@confect/cli/CodegenError";
import type { ConfectDirectory } from "@confect/cli/ConfectDirectory";
import type { ConvexDirectory } from "@confect/cli/ConvexDirectory";
import type { EvaluationError } from "@confect/cli/Evaluation";
import type * as FunctionPaths from "@confect/cli/FunctionPaths";
import type * as GroupPath from "@confect/cli/GroupPath";
import type * as GenerationSnapshot from "@confect/cli/GenerationSnapshot";
import type { PathInUseError } from "@confect/cli/PathInUseError";
import type { ProjectRoot } from "@confect/cli/ProjectRoot";
import * as TableModule from "@confect/cli/TableModule";
import { codegenHandler } from "@confect/cli/confect/codegen";
import { dev } from "@confect/cli/confect/dev";
import type { OperationError } from "@confect/cli/Watcher";
import { generateFunctions, writeGroups } from "@confect/cli/FunctionModule";
import { expectTypeOf } from "expect-type";
import type * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import type { PlatformError } from "effect/PlatformError";
import type * as Command from "effect/cli/Command";

type FileServices = FileSystem.FileSystem | Path.Path;
type GenerationServices = FileServices | ConfectDirectory | ConvexDirectory;

export default Test.root("EffectCallbacks")(function* () {
  yield* Test.fn(
    "preserves actual workflow inputs and inferred result, error, and service types",
  )(() => {
    expectTypeOf(TableModule.discover).toEqualTypeOf<
      Effect.Effect<
        Array<{ relativePath: string; tableName: string }>,
        | CodegenError.DuplicateTableNameError
        | CodegenError.InvalidTableFilenameError
        | PlatformError,
        FileServices | ConfectDirectory
      >
    >();
    expectTypeOf(TableModule.validate).parameters.toEqualTypeOf<
      [tableModules: ReadonlyArray<TableModule.TableModule>]
    >();
    expectTypeOf(TableModule.validate).returns.toEqualTypeOf<
      Effect.Effect<
        void,
        BuildError | CodegenError.InvalidTableDefaultExportError,
        FileServices | ConfectDirectory
      >
    >();
    expectTypeOf(writeGroups).parameters.toEqualTypeOf<
      [groups: ReadonlyArray<GenerationSnapshot.GroupSummary>]
    >();
    expectTypeOf(writeGroups).returns.toEqualTypeOf<
      Effect.Effect<
        Array<void>,
        PlatformError,
        GenerationServices | ProjectRoot
      >
    >();
    expectTypeOf(generateFunctions).parameters.toEqualTypeOf<
      [snapshot: GenerationSnapshot.GenerationSnapshot]
    >();
    expectTypeOf(generateFunctions).returns.toEqualTypeOf<
      Effect.Effect<
        FunctionPaths.FunctionPaths,
        | GroupPath.GroupModulePathIsNotATypeScriptFileError
        | PathInUseError
        | PlatformError,
        GenerationServices | ProjectRoot
      >
    >();
    expectTypeOf(codegenHandler).toEqualTypeOf<
      Effect.Effect<
        {
          functionPaths: FunctionPaths.FunctionPaths;
        },
        | CodegenError.CodegenError
        | GroupPath.GroupModulePathIsNotATypeScriptFileError
        | PlatformError,
        GenerationServices | ProjectRoot
      >
    >();
    expectTypeOf(dev).toEqualTypeOf<
      Command.Command<
        "dev",
        Record<never, never>,
        Record<never, never>,
        OperationError | EvaluationError | PathInUseError | PlatformError,
        GenerationServices | ProjectRoot
      >
    >();
  });
});
