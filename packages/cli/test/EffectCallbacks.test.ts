import type { BuildError } from "@confect/cli/BuildError";
import type * as CodegenError from "@confect/cli/CodegenError";
import type {
  ConfectDirectory,
  ConfectDirectoryNotFoundError,
} from "@confect/cli/ConfectDirectory";
import type {
  ConvexDirectory,
  ConvexDirectoryNotFoundError,
  InvalidConvexJsonError,
} from "@confect/cli/ConvexDirectory";
import type * as FunctionPaths from "@confect/cli/FunctionPaths";
import type * as GroupPath from "@confect/cli/GroupPath";
import type {
  ProjectRoot,
  ProjectRootNotFoundError,
} from "@confect/cli/ProjectRoot";
import type { EvaluationError } from "@confect/cli/Evaluation";
import type * as GenerationSnapshot from "@confect/cli/GenerationSnapshot";
import * as TableModule from "@confect/cli/TableModule";
import { codegenHandler } from "@confect/cli/confect/codegen";
import { dev } from "@confect/cli/confect/dev";
import type { OperationError } from "@confect/cli/Watcher";
import { generateFunctions, writeGroups } from "@confect/cli/FunctionModule";
import { expectTypeOf, it } from "@effect/vitest";
import type * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Option from "effect/Option";
import type * as Path from "effect/Path";
import type { PlatformError } from "effect/PlatformError";
import type * as Schema from "effect/Schema";
import type * as Command from "effect/cli/Command";

type FileServices = FileSystem.FileSystem | Path.Path;
type GenerationServices = FileServices | ConfectDirectory | ConvexDirectory;

it("preserves actual workflow inputs and inferred result, error, and service types", () => {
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
    Effect.Effect<Array<void>, PlatformError, GenerationServices | ProjectRoot>
  >();
  expectTypeOf(generateFunctions).parameters.toEqualTypeOf<
    [snapshot: GenerationSnapshot.GenerationSnapshot]
  >();
  expectTypeOf(generateFunctions).returns.toEqualTypeOf<
    Effect.Effect<
      FunctionPaths.FunctionPaths,
      GroupPath.GroupModulePathIsNotATypeScriptFileError | PlatformError,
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
      { componentDir: Option.Option<string> },
      Record<never, never>,
      | OperationError
      | EvaluationError
      | PlatformError
      | ConfectDirectoryNotFoundError
      | ConvexDirectoryNotFoundError
      | InvalidConvexJsonError
      | ProjectRootNotFoundError
      | Schema.SchemaError,
      FileServices
    >
  >();
});
