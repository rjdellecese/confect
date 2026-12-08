import { hashDirectory } from "alchemy/Command/Memo";
import type { MemoOptions as FileMemoOptions } from "alchemy/Command/Memo";
import { makeCommandRedactor } from "alchemy/Command/Redaction";
import type { CommandRedactor } from "alchemy/Command/Redaction";
import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import type { ProviderServiceInput } from "alchemy/Provider";
import type { ScopedPlanStatusSession } from "alchemy/Report";
import { Resource } from "alchemy/Resource";
import { initialCwd } from "alchemy/Util/Node";
import { sha256 } from "alchemy/Util/sha256";
import { execPath, env as processEnv } from "node:process";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { FileSystem } from "effect/FileSystem";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import { Path } from "effect/Path";
import type { PlatformError } from "effect/PlatformError";
import * as Predicate from "effect/Predicate";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as Struct from "effect/Struct";
import type { Providers } from "./Providers.js";
import { isNotFoundResponse } from "./internal/Lookup.js";
import * as Platform from "./internal/Platform.js";
import { propsFields } from "./internal/Diff.js";
import {
  authorizeDeploymentTarget,
  isSelfHostedTarget,
  readTargetCredential,
} from "./internal/Target.js";
import type { AuthorizedTarget } from "./internal/Target.js";

/**
 * A command that `Convex.Code` runs in its `cwd` before pushing, such as a code
 * generator.
 *
 * **Details**
 *
 * The commands `confect` and `convex` resolve to the `@confect/cli` and
 * `convex` packages installed in the backend workspace. Any other command is
 * looked up on `PATH`. The command runs with a minimal environment that
 * excludes the deploy key or admin key. Each line of its output streams to the
 * deploy's progress, with the key redacted.
 *
 * @category Models
 */
export interface PrepareCommand {
  /**
   * The executable to run.
   *
   * @category Models
   */
  readonly command: string;
  /**
   * The command's arguments, passed without a shell.
   *
   * @category Models
   */
  readonly args: ReadonlyArray<string>;
}

/**
 * How a `Convex.Code` push type-checks the functions before anything reaches
 * the deployment.
 *
 * **Details**
 *
 * The check is a step of its own. It runs after `prepare` and before the push
 * sets an environment variable or uploads a function, so a failed check leaves
 * the deployment as it was. `convex deploy` then pushes without checking
 * again.
 *
 * - `"enable"` runs `convex typecheck` in `cwd` and stops the push when the
 *   functions fail the check or cannot be checked, for example because
 *   `convex/` has no `tsconfig.json` or the compiler is not installed.
 * - `"try"` runs the same check and stops the push when the functions fail it,
 *   but pushes unchecked functions when they cannot be checked.
 * - `"disable"` pushes without checking.
 * - `{ command }` runs the command in `cwd` through the system shell, as a
 *   `package.json` script runs, and stops the push unless it exits with status 0.
 *   Use it to check with a compiler that Convex does not run, and make the
 *   command cover everything that `convex/` imports.
 *
 * Either check runs with the same minimal environment as `prepare`, without the
 * deploy key or admin key. A push that the check stops fails with
 * {@link TypeCheckFailedError}.
 *
 * @category Models
 */
export type TypeCheck =
  | "enable"
  | "try"
  | "disable"
  | {
      /**
       * The command line that type-checks the functions.
       *
       * @category Models
       */
      readonly command: string;
    };

/**
 * Inputs that a `Convex.Code` memo hashes to decide whether to skip a push: the
 * backend workspace's files and the values of environment variables that the
 * push reads.
 *
 * **Details**
 *
 * The file options are those of the `memo` option of Alchemy's `Command.Exec`,
 * with patterns relative to `cwd`. Without `include` or `exclude`, the memo
 * hashes every file under `cwd` that the `.gitignore` files from `cwd` up to
 * the repository root keep, plus the nearest package-manager lockfile.
 *
 * **Gotchas**
 *
 * - A change to a file that the push reads but the memo does not hash, such as a
 *   workspace package outside `cwd`, does not cause a push. Add a pattern that
 *   starts with `../` for it.
 * - Setting `include` or `exclude` stops hashing the lockfile unless `lockfile`
 *   is `true`.
 *
 * @category Models
 */
export interface MemoOptions {
  /**
   * Glob patterns of the files to hash, relative to `cwd`. A pattern that
   * starts with `../` reaches a file outside `cwd`. Without it, every file
   * under `cwd` is a candidate.
   *
   * @category Models
   */
  readonly include?: ReadonlyArray<string>;
  /**
   * Glob patterns of the files to leave out, relative to `cwd`. Without it, the
   * `.gitignore` files from `cwd` up to the repository root decide.
   *
   * @category Models
   */
  readonly exclude?: ReadonlyArray<string>;
  /**
   * Whether to hash the nearest `bun.lock`, `bun.lockb`, `package-lock.json`,
   * `pnpm-lock.yaml`, or `yarn.lock`, even when it is above `cwd`. It defaults
   * to `true` only when neither `include` nor `exclude` is set.
   *
   * @category Models
   */
  readonly lockfile?: boolean;
  /**
   * Values of the deployment's environment variables that the push reads, by
   * name, such as the variables that `auth.config.ts` uses. Changing a value
   * causes a push. The memo keeps only a digest of each value.
   *
   * @category Models
   */
  readonly environment?: Readonly<
    globalThis.Record<string, string | Redacted.Redacted<string>>
  >;
}

/**
 * Desired state of a `Convex.Code` push: the backend workspace, and either a
 * Convex cloud `deployment` with its `deployKey` or a self-hosted backend's
 * `selfHostedUrl` with its `adminKey`.
 *
 * @category Models
 */
export type CodeProps = (
  | {
      /**
       * The target deployment's name and Convex cloud URL, which must refer to
       * the same deployment. Use the deployment's `.convex.cloud` address even
       * when it serves a custom domain.
       *
       * @category Models
       */
      readonly deployment: { readonly name: string; readonly url: string };
      /**
       * A deploy key issued for this deployment. A project-level preview key is
       * rejected because the deployment must already exist.
       *
       * @category Models
       */
      readonly deployKey: Redacted.Redacted<string>;
      readonly selfHostedUrl?: never;
      readonly adminKey?: never;
    }
  | {
      /**
       * The URL of a self-hosted Convex backend, which the push targets as
       * Convex's CLI does with `CONVEX_SELF_HOSTED_URL`.
       *
       * @category Models
       */
      readonly selfHostedUrl: string;
      /**
       * The self-hosted backend's admin key, the value that Convex's CLI reads
       * from `CONVEX_SELF_HOSTED_ADMIN_KEY`.
       *
       * @category Models
       */
      readonly adminKey: Redacted.Redacted<string>;
      readonly deployment?: never;
      readonly deployKey?: never;
    }
) & {
  /**
   * The backend workspace directory, where the `convex` package is installed. A
   * relative path resolves against the directory that the deploy started in.
   *
   * @category Models
   *
   * @default "."
   */
  readonly cwd?: string;
  /**
   * A command to run before the push. A failing command prevents the push.
   *
   * @category Models
   */
  readonly prepare?: PrepareCommand;
  /**
   * The deployment's environment variables that the push sets, by name.
   *
   * **Details**
   *
   * The push writes every value in one request after the type check passes and
   * before `convex deploy` runs, without reading the deployment's variables.
   * After the push succeeds, it unsets the names that the last successful push
   * set and this one no longer lists. When `convex deploy` fails, times out, or
   * is interrupted, the push puts back the values that the last successful push
   * set and unsets the names it did not set, then fails with the original
   * error, or with `EnvironmentRestoreFailure` when that request fails too.
   * Removing the resource unsets every name, unless it is retained or the
   * pushed `auth.config.ts` reads one of them: Convex refuses that request, so
   * the names stay and the deploy's output says so. Changing `deployment` to
   * another deployment, or switching between a cloud deployment and a
   * self-hosted backend, replaces the resource: the names are unset on the
   * previous target and none is unset on the new one. The deploy key needs the
   * `deployment:env:write` action as well as `deployment:deploy`.
   *
   * @category Models
   */
  readonly env?: Readonly<
    globalThis.Record<string, string | Redacted.Redacted<string>>
  >;
  /**
   * How to type-check the functions before anything reaches the deployment. A
   * failed check fails the push with `TypeCheckFailedError`.
   *
   * @category Models
   *
   * @default "try"
   */
  readonly typeCheck?: TypeCheck;
  /**
   * The longest that each command may run: the `prepare` command, the type
   * check, then `convex deploy`. A number counts milliseconds; a string such as
   * `"20 minutes"` or a `Duration` also works. When a command runs longer, its
   * whole process group is stopped and the push fails with `CommandTimeout`.
   *
   * Without it, a command may run indefinitely. `convex deploy` waits while the
   * deployment validates its schema and backfills new indexes, which takes time
   * in proportion to the deployment's data, so no default limit suits every
   * push.
   *
   * @category Models
   */
  readonly timeout?: Duration.Input;
  /**
   * Skips the push when the hash of its inputs matches the last push's. `true`
   * hashes every file under `cwd` that `.gitignore` keeps, plus the nearest
   * lockfile; {@link MemoOptions} selects the files and adds environment
   * variable values.
   *
   * @category Models
   *
   * @default false
   */
  readonly memo?: MemoOptions | boolean;
};

/**
 * Observed state of a `Convex.Code` push.
 *
 * @category Models
 */
export interface CodeAttributes {
  /**
   * The name of the deployment that received the push, absent for a self-hosted
   * backend, which has no deployment name.
   *
   * @category Models
   */
  readonly name?: string;
  /**
   * The Convex cloud URL of the deployment that received the push, from
   * `deployment.url`, or the self-hosted backend's URL from `selfHostedUrl`,
   * without trailing slashes. Pass it to a resource that must wait for the
   * push.
   *
   * @category Models
   */
  readonly url: string;
  /**
   * The URL that clients use to call the deployment's functions, as Convex
   * reported it before the push. It follows the deployment's `CONVEX_CLOUD_URL`
   * override, such as a custom domain, and is otherwise the deployment's
   * default Convex cloud URL, or the origin that a self-hosted backend reports
   * for itself. Pass it to a frontend as its Convex URL.
   *
   * @category Models
   */
  readonly convexCloudUrl: string;
  /**
   * The URL that serves the deployment's HTTP actions, as Convex reported it
   * before the push. It follows the deployment's `CONVEX_SITE_URL` override,
   * and is otherwise the deployment's default `.convex.site` URL, or the site
   * origin that a self-hosted backend reports for itself.
   *
   * @category Models
   */
  readonly convexSiteUrl: string;
  /**
   * The hash of the push's memo inputs, absent when `memo` is off. It contains
   * a digest of the deploy key or admin key, never the key itself.
   *
   * @category Models
   */
  readonly inputHash?: string;
}

/**
 * A code push to one deployment, with {@link CodeProps} as its input and
 * {@link CodeAttributes} as its output.
 *
 * @category Resources
 */
export type Code = Resource<
  "Convex.Code",
  CodeProps,
  CodeAttributes,
  never,
  Providers
>;

/**
 * Declares a push of a plain Convex backend: runs the optional `prepare`
 * command, type-checks the functions, sets the `env` variables, then runs
 * `convex deploy` from `cwd`.
 *
 * **When to use**
 *
 * Use for a Convex application without Confect codegen. For a Confect backend,
 * use `Confect.Backend`.
 *
 * **Details**
 *
 * The push uses the `convex` package installed in the backend workspace and
 * targets the deployment that the deploy key selects, or `selfHostedUrl` with
 * its admin key, independently of the workspace's environment files. Before the
 * push, the resource reads the deployment's canonical URLs from Convex and
 * outputs them as `convexCloudUrl` and `convexSiteUrl`. A push to a cloud
 * deployment stops before uploading unless the CLI selected the deployment that
 * reported those URLs.
 *
 * Each line that the commands write streams to the deploy's progress, with the
 * deploy key or admin key redacted. A failed command reports its phase, its
 * exit status, and the last lines of its output, redacted the same way.
 *
 * With `memo`, Alchemy compares a hash of the push's inputs with the last
 * push's when it plans the deploy, and skips the push when they match, keeping
 * the outputs of the last push. The hash covers the memo's files and
 * environment variable values, the `env` values, `cwd`, the target deployment
 * or self-hosted URL, a digest of the deploy key or admin key, the `prepare`
 * command, the type check, and the `convex deploy` command.
 *
 * **Gotchas**
 *
 * - Without `memo`, the code is pushed on every `alchemy deploy`, even when
 *   nothing changed.
 * - With `memo`, a change that the hash does not cover never causes a push, so
 *   old code stays deployed. This includes a file outside the memo's patterns,
 *   an environment variable that `auth.config.ts` reads but neither `env` nor
 *   `memo.environment` lists, and code pushed to the deployment outside the
 *   stack.
 * - The memo can skip the push only when every prop is known as Alchemy plans the
 *   deploy. A prop taken from an output that the same deploy produces, such as
 *   the `url` of a `Convex.EnvironmentVariable` it writes, means a push.
 *   `alchemy deploy --force` also pushes.
 * - `alchemy drift` skips the resource.
 * - Removing the resource does not erase the deployed functions or data.
 * - Declaration order creates no dependency. To push after a
 *   `Convex.EnvironmentVariable` is written, pass that resource's `url` as
 *   `deployment.url` or `selfHostedUrl`. The push's own `env` needs no such
 *   wiring.
 * - The previous values that a failed push puts back are the ones the stack last
 *   pushed, kept in its state. A value that was changed outside the stack, or
 *   that a name held before the stack first set it, is not restored.
 * - A deploy whose process is killed between setting the variables and the end of
 *   the push restores nothing. The next deploy sets every `env` value again,
 *   but a name that only the killed deploy introduced stays set if it has since
 *   left `env`.
 *
 * **Example** (Skipping a push whose inputs are unchanged)
 *
 * ```ts
 * import * as Convex from "@confect/alchemy/Convex";
 * import * as Alchemy from "alchemy";
 * import * as Config from "effect/Config";
 * import * as Effect from "effect/Effect";
 *
 * export default Alchemy.Stack(
 *   "Notes",
 *   {
 *     providers: Convex.providers(),
 *     state: Alchemy.localState(),
 *   },
 *   Effect.gen(function* () {
 *     const code = yield* Convex.Code("Code", {
 *       deployment: {
 *         name: "happy-animal-123",
 *         url: "https://happy-animal-123.convex.cloud",
 *       },
 *       deployKey: yield* Config.Redacted("CONVEX_DEPLOY_KEY"),
 *       cwd: "apps/backend",
 *       timeout: "20 minutes",
 *       memo: {
 *         include: ["convex/**", "convex.json", "package.json"],
 *         lockfile: true,
 *         environment: {
 *           CLERK_JWT_ISSUER_DOMAIN: yield* Config.String(
 *             "CLERK_JWT_ISSUER_DOMAIN",
 *           ),
 *         },
 *       },
 *     });
 *
 *     return { convexUrl: code.convexCloudUrl };
 *   }),
 * );
 * ```
 *
 * @category Resources
 */
export const Code = Resource<Code>("Convex.Code");

const CommandPhase = Schema.Literals(["prepare", "typecheck", "deploy"]);

type CommandPhase = typeof CommandPhase.Type;

const describeWithOutput = (summary: string, output: string | undefined) =>
  output === undefined
    ? summary
    : `${summary} Its output ended with:\n${output}`;

const CommandFailureTypeId = "~@confect/alchemy/Code/CommandFailure";

/**
 * A `Convex.Code` command that could not run or exited with a nonzero status.
 * It carries the `phase`, the `exitStatus`, and the end of the command's
 * `output`, with the deploy key or admin key redacted.
 *
 * @category Errors
 */
export class CommandFailure extends Schema.TaggedError<CommandFailure>()(
  "CommandFailure",
  {
    /**
     * The command that failed: the `prepare` command, the `typeCheck` command,
     * or `convex deploy`.
     *
     * @category Errors
     */
    phase: CommandPhase,
    /**
     * The command's exit status, absent when it could not start or a signal
     * stopped it.
     *
     * @category Errors
     */
    exitStatus: Schema.optionalKey(Schema.Int),
    /**
     * The last lines that the command wrote to standard output and standard
     * error, with the deploy key or admin key redacted, absent when it wrote
     * nothing.
     *
     * @category Errors
     */
    output: Schema.optionalKey(Schema.String),
  },
) {
  /**
   * Marks this value as a `CommandFailure` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [CommandFailureTypeId] = CommandFailureTypeId;

  /**
   * Returns `true` when the value is a `CommandFailure`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(value: unknown): value is CommandFailure {
    return Predicate.hasProperty(value, CommandFailureTypeId);
  }

  override get message(): string {
    return describeWithOutput(
      this.exitStatus === undefined
        ? `Could not run the ${this.phase} command.`
        : `The ${this.phase} command exited with status ${this.exitStatus}.`,
      this.output,
    );
  }
}

const CommandTimeoutTypeId = "~@confect/alchemy/Code/CommandTimeout";

/**
 * A `Convex.Code` command that ran longer than the resource's `timeout`. Its
 * whole process group was stopped before the error was reported.
 *
 * @category Errors
 */
export class CommandTimeout extends Schema.TaggedError<CommandTimeout>()(
  "CommandTimeout",
  {
    /**
     * The command that ran too long: the `prepare` command or `convex deploy`.
     *
     * @category Errors
     */
    phase: CommandPhase,
    /**
     * The timeout that the command exceeded, formatted as a duration.
     *
     * @category Errors
     */
    timeout: Schema.NonEmptyString,
    /**
     * The last lines that the command wrote before it was stopped, with the
     * deploy key or admin key redacted, absent when it wrote nothing.
     *
     * @category Errors
     */
    output: Schema.optionalKey(Schema.String),
  },
) {
  /**
   * Marks this value as a `CommandTimeout` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [CommandTimeoutTypeId] = CommandTimeoutTypeId;

  /**
   * Returns `true` when the value is a `CommandTimeout`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(value: unknown): value is CommandTimeout {
    return Predicate.hasProperty(value, CommandTimeoutTypeId);
  }

  override get message(): string {
    return describeWithOutput(
      `The ${this.phase} command did not finish within ${this.timeout}, so its processes were stopped.`,
      this.output,
    );
  }
}

const EnvironmentRestoreFailureTypeId =
  "~@confect/alchemy/Code/EnvironmentRestoreFailure";

/**
 * A `Convex.Code` push failed after it set its `env` variables, and the request
 * that puts their previous values back failed too.
 *
 * **Details**
 *
 * The deployment still holds the values of the failed push under
 * `variableNames`, where the functions deployed before read them. The next
 * successful deploy sets them again. To put the previous values back sooner,
 * deploy the stack as it was last deployed.
 *
 * @category Errors
 */
export class EnvironmentRestoreFailure extends Schema.TaggedError<EnvironmentRestoreFailure>()(
  "EnvironmentRestoreFailure",
  {
    /**
     * The names that still hold the values of the failed push.
     *
     * @category Errors
     */
    variableNames: Schema.Array(Schema.String),
    /**
     * Why the push failed, with the deploy key or admin key redacted.
     *
     * @category Errors
     */
    pushFailure: Schema.String,
    /**
     * Why the previous values could not be put back.
     *
     * @category Errors
     */
    restoreFailure: Schema.String,
  },
) {
  /**
   * Marks this value as an `EnvironmentRestoreFailure` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [EnvironmentRestoreFailureTypeId] = EnvironmentRestoreFailureTypeId;

  /**
   * Returns `true` when the value is an `EnvironmentRestoreFailure`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(value: unknown): value is EnvironmentRestoreFailure {
    return Predicate.hasProperty(value, EnvironmentRestoreFailureTypeId);
  }

  override get message(): string {
    return `The push failed, and the environment variables it had set could not be put back, so ${Array.join(this.variableNames, ", ")} still hold the values of the failed push. The push failed with:\n${this.pushFailure}\nPutting the previous values back failed with:\n${this.restoreFailure}`;
  }
}

const InvalidTimeoutTypeId = "~@confect/alchemy/Code/InvalidTimeout";

/**
 * A `Convex.Code` `timeout` that is not a positive, finite duration. The
 * resource fails with it before running any command.
 *
 * @category Errors
 */
export class InvalidTimeout extends Schema.TaggedError<InvalidTimeout>()(
  "InvalidTimeout",
  {},
) {
  /**
   * Marks this value as an `InvalidTimeout` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [InvalidTimeoutTypeId] = InvalidTimeoutTypeId;

  /**
   * Returns `true` when the value is an `InvalidTimeout`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(value: unknown): value is InvalidTimeout {
    return Predicate.hasProperty(value, InvalidTimeoutTypeId);
  }

  override get message(): string {
    return "Invalid Convex.Code timeout: use a positive, finite duration.";
  }
}

const TypeCheckFailedErrorTypeId =
  "~@confect/alchemy/Code/TypeCheckFailedError";

/**
 * The functions of a `Convex.Code` push did not pass the type check, or could
 * not be checked, so the deployment keeps the functions and the environment
 * variables it had.
 *
 * **Details**
 *
 * `output` is the end of what the type check wrote, with the deploy key or
 * admin key redacted: the report of `convex typecheck`, or the output of the
 * `typeCheck` command. `Functions.make` requires a check, because the check is
 * what rejects a function that uses bindings the stack does not declare.
 *
 * @category Errors
 */
export class TypeCheckFailedError extends Schema.TaggedError<TypeCheckFailedError>()(
  "TypeCheckFailedError",
  {
    /**
     * The backend workspace directory whose functions were checked.
     *
     * @category Errors
     */
    cwd: Schema.String,
    /**
     * The last lines that the type check wrote, absent when it wrote nothing,
     * for example because the `typeCheck` command could not start.
     *
     * @category Errors
     */
    output: Schema.optionalKey(Schema.String),
  },
) {
  /**
   * Marks this value as a `TypeCheckFailedError` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [TypeCheckFailedErrorTypeId] = TypeCheckFailedErrorTypeId;

  /**
   * Returns `true` when the value is a `TypeCheckFailedError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(value: unknown): value is TypeCheckFailedError {
    return Predicate.hasProperty(value, TypeCheckFailedErrorTypeId);
  }

  /**
   * Returns a message with the directory and the end of the type check's
   * output.
   *
   * @category Getters
   */
  override get message(): string {
    return describeWithOutput(
      `The Convex functions in ${this.cwd} did not pass the type check, so they were not pushed.`,
      this.output,
    );
  }
}

const decodeTimeout = (
  timeout: Duration.Input | undefined,
): Result.Result<Duration.Duration | undefined, InvalidTimeout> => {
  if (timeout === undefined) {
    return Result.succeed(undefined);
  }
  const decodedTimeout = Duration.fromInput(timeout);
  return Option.isSome(decodedTimeout) &&
    Duration.isFinite(decodedTimeout.value) &&
    Duration.isPositive(decodedTimeout.value)
    ? Result.succeed(decodedTimeout.value)
    : Result.fail(InvalidTimeout.make({}));
};

const PackageManifest = Schema.fromJsonString(
  Schema.Struct({
    bin: Schema.Union([
      Schema.String,
      Schema.Record(Schema.String, Schema.String),
    ]),
  }),
);

const resolveInstalledCommand = Effect.fn(function* (
  workingDirectory: string,
  requestedCommand: PrepareCommand,
  commandPhase: CommandFailure["phase"],
) {
  if (
    requestedCommand.command !== "confect" &&
    requestedCommand.command !== "convex"
  ) {
    return requestedCommand;
  }
  const path = yield* Path;
  const fileSystem = yield* FileSystem;
  const packageName =
    requestedCommand.command === "confect" ? "@confect/cli" : "convex";
  const findPackageManifest = (
    searchDirectory: string,
  ): Effect.Effect<string, CommandFailure> => {
    const candidateManifestPath = path.join(
      searchDirectory,
      "node_modules",
      packageName,
      "package.json",
    );
    const parentDirectory = path.dirname(searchDirectory);
    return fileSystem.exists(candidateManifestPath).pipe(
      Effect.orElseSucceed(() => false),
      Effect.flatMap((manifestExists) =>
        manifestExists
          ? Effect.succeed(candidateManifestPath)
          : parentDirectory === searchDirectory
            ? Effect.fail(CommandFailure.make({ phase: commandPhase }))
            : findPackageManifest(parentDirectory),
      ),
    );
  };
  const installedManifestPath = yield* findPackageManifest(
    path.resolve(workingDirectory),
  );
  const packageManifest = yield* fileSystem
    .readFileString(installedManifestPath)
    .pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(PackageManifest)),
      Effect.mapError(() => CommandFailure.make({ phase: commandPhase })),
    );
  const binPath =
    typeof packageManifest.bin === "string"
      ? packageManifest.bin
      : packageManifest.bin[requestedCommand.command];
  if (binPath === undefined || binPath === "") {
    return yield* CommandFailure.make({ phase: commandPhase });
  }
  const executablePath = path.resolve(
    path.dirname(installedManifestPath),
    binPath,
  );
  return [".cjs", ".mjs", ".js"].includes(path.extname(binPath))
    ? { command: execPath, args: [executablePath, ...requestedCommand.args] }
    : { command: executablePath, args: requestedCommand.args };
});

const terminationGracePeriod = Duration.seconds(1);
const outputDrainPeriod = Duration.seconds(1);
const outputTailLineLimit = 50;
const outputTailCharacterLimit = 8000;

const appendOutputLine =
  (outputLine: string) => (outputLines: ReadonlyArray<string>) =>
    Array.takeRight(Array.append(outputLines, outputLine), outputTailLineLimit);

const renderOutputTail = (
  outputLines: ReadonlyArray<string>,
): string | undefined => {
  const outputText = String.trimEnd(Array.join(outputLines, "\n"));
  if (String.isEmpty(String.trim(outputText))) {
    return undefined;
  }
  return outputText.length > outputTailCharacterLimit
    ? String.slice(-outputTailCharacterLimit)(outputText)
    : outputText;
};

/**
 * Returns the error fields with the end of the command's output added, when the
 * command wrote anything.
 */
const withOutputTail = <Fields extends object>(
  errorFields: Fields,
  outputLines: ReadonlyArray<string>,
): Fields & { output?: string } => {
  const output = renderOutputTail(outputLines);
  if (output === undefined) {
    return errorFields;
  }
  return { ...errorFields, output };
};

/**
 * Returns a redactor for every form of the credential that a command might
 * print: the whole key, and the secret after the key's `|` separator.
 */
const credentialRedactor = (credentialValue: string) => {
  const [, ...secretSegments] = String.split(credentialValue, "|");
  const credentialSecret = Array.join(secretSegments, "|");
  const credential = Redacted.make(credentialValue);
  return makeCommandRedactor(
    String.isNonEmpty(credentialSecret)
      ? { credential, credentialSecret: Redacted.make(credentialSecret) }
      : { credential },
  );
};

/**
 * A command line that the system shell runs, as a `package.json` script runs.
 */
interface ShellCommand {
  readonly commandLine: string;
}

interface CommandReporting {
  readonly session: ScopedPlanStatusSession;
  readonly redactor: CommandRedactor;
  readonly timeout: Duration.Duration | undefined;
  /**
   * Runs for each line that the command writes, after redaction.
   */
  readonly onOutputLine?: (outputLine: string) => Effect.Effect<void>;
}

const runCommand = Effect.fn("Convex.Code.runCommand")(function* (
  commandPhase: CommandPhase,
  workingDirectory: string,
  requestedCommand: PrepareCommand | ShellCommand,
  commandEnvironment: Readonly<globalThis.Record<string, string>>,
  commandReporting: CommandReporting,
) {
  const spawnOptions = {
    cwd: workingDirectory,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    extendEnv: false,
    env: commandEnvironment,
    killSignal: "SIGTERM",
    forceKillAfter: terminationGracePeriod,
  } as const;
  const command =
    "commandLine" in requestedCommand
      ? ChildProcess.make(requestedCommand.commandLine, {
          ...spawnOptions,
          shell: true,
        })
      : yield* resolveInstalledCommand(
          workingDirectory,
          requestedCommand,
          commandPhase,
        ).pipe(
          Effect.map((resolvedCommand) =>
            ChildProcess.make(
              resolvedCommand.command,
              resolvedCommand.args,
              spawnOptions,
            ),
          ),
        );
  const childProcessSpawner = yield* ChildProcessSpawner;
  const outputLines = yield* Ref.make<ReadonlyArray<string>>([]);
  const childProcess = yield* childProcessSpawner
    .spawn(command)
    .pipe(Effect.mapError(() => CommandFailure.make({ phase: commandPhase })));
  const decodeLines = (output: Stream.Stream<Uint8Array, PlatformError>) =>
    output.pipe(
      Stream.decodeText,
      commandReporting.redactor.stream,
      Stream.splitLines,
    );
  const relayOutput = decodeLines(childProcess.stdout).pipe(
    Stream.merge(decodeLines(childProcess.stderr)),
    Stream.runForEach((outputLine) =>
      commandReporting.session
        .note(outputLine, { kind: "output" })
        .pipe(
          Effect.andThen(Ref.update(outputLines, appendOutputLine(outputLine))),
          Effect.andThen(
            commandReporting.onOutputLine?.(outputLine) ?? Effect.void,
          ),
        ),
    ),
    Effect.ignore,
  );
  const awaitExit = Effect.gen(function* () {
    const relayFiber = yield* Effect.forkChild(relayOutput);
    const exitResult = yield* Effect.result(childProcess.exitCode);
    yield* Fiber.join(relayFiber).pipe(Effect.timeoutOption(outputDrainPeriod));
    return exitResult;
  });
  const commandTimeout = commandReporting.timeout;
  const exitResult = yield* commandTimeout === undefined
    ? awaitExit
    : Effect.timeoutOrElse(awaitExit, {
        duration: commandTimeout,
        orElse: () =>
          Ref.get(outputLines).pipe(
            Effect.flatMap((timeoutOutputLines) =>
              Effect.fail(
                CommandTimeout.make(
                  withOutputTail(
                    {
                      phase: commandPhase,
                      timeout: Duration.format(commandTimeout),
                    },
                    timeoutOutputLines,
                  ),
                ),
              ),
            ),
          ),
      });
  const failureOutputLines = yield* Ref.get(outputLines);
  if (Result.isFailure(exitResult)) {
    return yield* CommandFailure.make(
      withOutputTail({ phase: commandPhase }, failureOutputLines),
    );
  }
  if (exitResult.success !== 0) {
    return yield* CommandFailure.make(
      withOutputTail(
        { phase: commandPhase, exitStatus: exitResult.success },
        failureOutputLines,
      ),
    );
  }
}, Effect.scoped);

const deploymentEnvFile = (
  authorizedTarget: AuthorizedTarget,
  credentialValue: string,
) =>
  Match.valueTags(authorizedTarget, {
    Cloud: () => `CONVEX_DEPLOY_KEY=${credentialValue}\n`,
    SelfHosted: ({ url }) =>
      `CONVEX_SELF_HOSTED_URL=${url}\nCONVEX_SELF_HOSTED_ADMIN_KEY=${credentialValue}\n`,
  });

/**
 * Returns the `convex deploy` arguments, and the environment they add, for a
 * push to `authorizedTarget` whose env file is `envFile`.
 *
 * **Details**
 *
 * `convex deploy` selects a cloud deployment from its deploy key, so a cloud
 * push runs a check before uploading that fails unless the canonical URL of the
 * deployment the CLI selected is `expectedConvexCloudUrl`. A self-hosted push
 * needs no check: the CLI pushes to exactly the URL in the env file, and the
 * check would compare the canonical URL that the same backend reports twice.
 *
 * @internal
 */
export const deployInvocation = (
  authorizedTarget: AuthorizedTarget,
  envFile: string,
  expectedConvexCloudUrl: string,
): {
  readonly args: ReadonlyArray<string>;
  readonly env: Readonly<globalThis.Record<string, string>>;
} =>
  Match.valueTags(authorizedTarget, {
    Cloud: () => ({
      args: [
        "deploy",
        "--typecheck=disable",
        "--cmd-url-env-var-name",
        "ALCHEMY_SELECTED_ORIGIN",
        "--cmd",
        'node -e "process.exit(process.env.ALCHEMY_SELECTED_ORIGIN===process.env.ALCHEMY_EXPECTED_ORIGIN?0:1)"',
        "--env-file",
        envFile,
      ],
      env: { ALCHEMY_EXPECTED_ORIGIN: expectedConvexCloudUrl },
    }),
    SelfHosted: () => ({
      args: ["deploy", "--typecheck=disable", "--env-file", envFile],
      env: {},
    }),
  });

/**
 * What `convex deploy` writes when it stops because the functions failed its
 * type check or, with `--typecheck=enable`, could not be checked. The CLI exits
 * with status 1 for every failure, so this is what tells a failed type check
 * from any other failed push.
 */
const uncheckableMarker = "Unable to typecheck";

const typeCheckFingerprint = (typeCheck: TypeCheck | undefined) =>
  typeof typeCheck === "object"
    ? `command:${typeCheck.command}`
    : (typeCheck ?? "try");

const typeCheckInvocation = (
  typeCheck: TypeCheck | undefined,
): PrepareCommand | ShellCommand | undefined =>
  typeof typeCheck === "object"
    ? { commandLine: typeCheck.command }
    : typeCheck === "disable"
      ? undefined
      : { command: "convex", args: ["typecheck"] };

const enabledMemo = (memo: CodeProps["memo"]) =>
  memo === undefined || memo === false ? undefined : memo;

/**
 * The options that Alchemy's `hashDirectory` takes. It declares its glob lists
 * as mutable arrays, so each list that is present is passed as a copy.
 */
const fileMemoOptions = (memoOptions: MemoOptions | true): FileMemoOptions => {
  if (memoOptions === true) {
    return {};
  }
  const lockfileOptions: FileMemoOptions = Struct.pick(memoOptions, [
    "lockfile",
  ]);
  const includeOptions: FileMemoOptions =
    memoOptions.include === undefined
      ? lockfileOptions
      : { ...lockfileOptions, include: Array.copy(memoOptions.include) };
  return memoOptions.exclude === undefined
    ? includeOptions
    : { ...includeOptions, exclude: Array.copy(memoOptions.exclude) };
};

const MemoFingerprint = Schema.fromJsonString(
  Schema.Struct({
    cwd: Schema.String,
    target: Schema.Struct({
      _tag: Schema.Literals(["Cloud", "SelfHosted"]),
      name: Schema.NullOr(Schema.String),
      url: Schema.String,
    }),
    credential: Schema.String,
    prepare: Schema.NullOr(
      Schema.Struct({
        command: Schema.String,
        args: Schema.Array(Schema.String),
      }),
    ),
    typeCheck: Schema.String,
    deploy: Schema.Array(Schema.String),
    environment: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
    files: Schema.String,
  }),
);

const byEnvironmentVariableName = Order.mapInput(
  Order.String,
  ([variableName]: readonly [string, unknown]) => variableName,
);

/**
 * Hashes a push's memo inputs. The hash covers digests of the credential and of
 * the environment variable values, never the values themselves.
 */
const computeInputHash = Effect.fn("Convex.Code.computeInputHash")(function* (
  codeProps: CodeProps,
  memoOptions: MemoOptions | true,
  authorizedTarget: AuthorizedTarget,
  credentialValue: string,
) {
  const fileHash = yield* hashDirectory(
    codeProps.cwd === undefined
      ? { memo: fileMemoOptions(memoOptions) }
      : { cwd: codeProps.cwd, memo: fileMemoOptions(memoOptions) },
  );
  const credentialDigest = yield* sha256(credentialValue);
  const environmentDigests = yield* Effect.forEach(
    Array.sort(
      Record.toEntries(
        memoOptions === true
          ? (codeProps.env ?? {})
          : { ...memoOptions.environment, ...codeProps.env },
      ),
      byEnvironmentVariableName,
    ),
    ([variableName, variableValue]) =>
      sha256(
        Redacted.isRedacted(variableValue)
          ? Redacted.value(variableValue)
          : variableValue,
      ).pipe(Effect.map((valueDigest) => [variableName, valueDigest] as const)),
    { concurrency: 1 },
  );
  const fingerprint = yield* Schema.encodeEffect(MemoFingerprint)({
    cwd: codeProps.cwd ?? ".",
    target: {
      _tag: authorizedTarget._tag,
      name: Match.valueTags(authorizedTarget, {
        Cloud: ({ name }) => name,
        SelfHosted: () => null,
      }),
      url: authorizedTarget.url,
    },
    credential: credentialDigest,
    prepare:
      codeProps.prepare === undefined
        ? null
        : { command: codeProps.prepare.command, args: codeProps.prepare.args },
    typeCheck: typeCheckFingerprint(codeProps.typeCheck),
    deploy: [
      "convex",
      ...deployInvocation(authorizedTarget, "deployment.env", "").args,
    ],
    environment: environmentDigests,
    files: fileHash,
  });
  return yield* sha256(fingerprint);
});

/**
 * The variables of Alchemy's own environment that the commands inherit: the
 * ones a process needs to find programs, temporary files, a locale, and a
 * proxy. Every other variable stays out of the commands' environment.
 */
const inheritedEnvironmentVariableNames: ReadonlySet<string> = new Set([
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "WINDIR",
  "SYSTEMDRIVE",
  "PROGRAMDATA",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "COMSPEC",
  "TMP",
  "TEMP",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "HTTPS_PROXY",
  "HTTP_PROXY",
  "NO_PROXY",
  "NODE_EXTRA_CA_CERTS",
]);

const updateAction = { action: "update" } as const;
const noopAction = { action: "noop" } as const;
const replaceAction = { action: "replace" } as const;

/**
 * Returns whether the declared props push to another deployment than the saved
 * ones: a cloud deployment with another name, or a change between a cloud
 * deployment and a self-hosted backend. Such a change replaces the resource, so
 * the previous deployment's `env` names are unset there and none is unset on
 * the new one. A deployment name that is not known yet does not count while
 * planning, so the push checks again once it is known. Another `selfHostedUrl`
 * never counts, because it may be one backend's new address.
 */
const pushesToAnotherDeployment = (
  newCodeProps: unknown,
  oldCodeProps: CodeProps,
) => {
  const requestedFields = propsFields<CodeProps>(newCodeProps);
  if (requestedFields === undefined) {
    return false;
  }
  const isSelfHosted = requestedFields.selfHostedUrl !== undefined;
  if (isSelfHosted !== isSelfHostedTarget(oldCodeProps)) {
    return true;
  }
  if (isSelfHosted || requestedFields.deployment === undefined) {
    return false;
  }
  const requestedDeploymentName = propsFields<{
    readonly name: string;
    readonly url: string;
  }>(requestedFields.deployment)?.name;
  return (
    requestedDeploymentName !== undefined &&
    isResolved(requestedDeploymentName) &&
    requestedDeploymentName !== oldCodeProps.deployment?.name
  );
};

const provider = Effect.gen(function* () {
  const { makeDeploymentClient } = yield* Platform.make;
  return {
    list: () => Effect.succeed([]),
    diff: Effect.fn(function* ({
      news: newCodeProps,
      olds: oldCodeProps,
      output,
    }) {
      if (pushesToAnotherDeployment(newCodeProps, oldCodeProps)) {
        return replaceAction;
      }
      if (output?.inputHash === undefined || !isResolved(newCodeProps)) {
        return updateAction;
      }
      const memoOptions = enabledMemo(newCodeProps.memo);
      if (memoOptions === undefined) {
        return updateAction;
      }
      const currentInputHash = yield* Effect.gen(function* () {
        const authorizedTarget = yield* Effect.fromResult(
          authorizeDeploymentTarget(newCodeProps, "scoped"),
        );
        const credentialValue = yield* Effect.fromResult(
          readTargetCredential(authorizedTarget),
        );
        return yield* computeInputHash(
          newCodeProps,
          memoOptions,
          authorizedTarget,
          credentialValue,
        );
      }).pipe(Effect.option);
      return Option.contains(currentInputHash, output.inputHash)
        ? noopAction
        : updateAction;
    }),
    reconcile: Effect.fn(function* ({
      news: newCodeProps,
      olds: oldCodeProps,
      session,
    }) {
      const authorizedTarget = yield* Effect.fromResult(
        authorizeDeploymentTarget(newCodeProps, "scoped"),
      );
      const commandTimeout = yield* Effect.fromResult(
        decodeTimeout(newCodeProps.timeout),
      );
      const credentialValueBeforePrepare = yield* Effect.fromResult(
        readTargetCredential(authorizedTarget),
      );
      const commandReporting = {
        session,
        redactor: credentialRedactor(credentialValueBeforePrepare),
        timeout: commandTimeout,
      };
      const path = yield* Path;
      const fileSystem = yield* FileSystem;
      const workingDirectory = path.resolve(
        initialCwd,
        newCodeProps.cwd ?? ".",
      );
      const temporaryDirectory = yield* fileSystem
        .makeTempDirectoryScoped()
        .pipe(Effect.mapError(() => CommandFailure.make({ phase: "deploy" })));
      const envFile = path.join(temporaryDirectory, "deployment.env");
      const inheritedEnvironment = Record.fromEntries(
        Array.flatMap(
          Record.toEntries(processEnv),
          ([variableName, variableValue]) => {
            const normalizedName = String.toUpperCase(variableName);
            return variableValue !== undefined &&
              inheritedEnvironmentVariableNames.has(normalizedName)
              ? [[normalizedName, variableValue] as const]
              : [];
          },
        ),
      );
      const isolatedEnv = {
        ...inheritedEnvironment,
        PATH:
          inheritedEnvironment.PATH === undefined
            ? path.dirname(execPath)
            : `${path.dirname(execPath)}${path.sep === "\\" ? ";" : ":"}${inheritedEnvironment.PATH}`,
        HOME: temporaryDirectory,
        USERPROFILE: temporaryDirectory,
        APPDATA: temporaryDirectory,
        LOCALAPPDATA: temporaryDirectory,
        XDG_CONFIG_HOME: temporaryDirectory,
        XDG_DATA_HOME: temporaryDirectory,
        XDG_CACHE_HOME: temporaryDirectory,
        CI: "1",
      };
      if (newCodeProps.prepare !== undefined) {
        yield* runCommand(
          "prepare",
          workingDirectory,
          newCodeProps.prepare,
          isolatedEnv,
          commandReporting,
        );
      }
      const typeCheck = typeCheckInvocation(newCodeProps.typeCheck);
      if (typeCheck !== undefined) {
        const uncheckable = yield* Ref.make(false);
        yield* runCommand(
          "typecheck",
          workingDirectory,
          typeCheck,
          isolatedEnv,
          {
            ...commandReporting,
            onOutputLine: (outputLine) =>
              String.includes(uncheckableMarker)(outputLine)
                ? Ref.set(uncheckable, true)
                : Effect.void,
          },
        ).pipe(
          Effect.catchIf(
            (failure): failure is CommandFailure =>
              CommandFailure.is(failure) && failure.exitStatus !== undefined,
            (commandFailure) =>
              Ref.get(uncheckable).pipe(
                Effect.flatMap((couldNotCheck) =>
                  couldNotCheck && (newCodeProps.typeCheck ?? "try") === "try"
                    ? session.note(
                        "The functions could not be type-checked, so they are pushed unchecked.",
                      )
                    : Effect.fail(
                        TypeCheckFailedError.make({
                          cwd: workingDirectory,
                          ...Struct.pick(commandFailure, ["output"]),
                        }),
                      ),
                ),
              ),
          ),
        );
      }
      const credentialValue = yield* Effect.fromResult(
        readTargetCredential(authorizedTarget),
      );
      yield* fileSystem
        .writeFileString(
          envFile,
          deploymentEnvFile(authorizedTarget, credentialValue),
          { mode: 0o600, flag: "wx" },
        )
        .pipe(Effect.mapError(() => CommandFailure.make({ phase: "deploy" })));
      const deploymentClient = yield* makeDeploymentClient(authorizedTarget);
      const canonicalUrls = yield* deploymentClient.getCanonicalUrls;
      const deploy = deployInvocation(
        authorizedTarget,
        envFile,
        canonicalUrls.convexCloudUrl,
      );
      // The memo covers what this push sends, so it is hashed before the push. A
      // file edited while the push runs then differs from the saved hash, and
      // the next deploy pushes it.
      const memoOptions = enabledMemo(newCodeProps.memo);
      const inputHash =
        memoOptions === undefined
          ? undefined
          : yield* computeInputHash(
              newCodeProps,
              memoOptions,
              authorizedTarget,
              credentialValue,
            ).pipe(
              Effect.catch(() =>
                session
                  .note(
                    "Could not hash the memo inputs, so the next deploy pushes again.",
                  )
                  .pipe(Effect.as(undefined)),
              ),
            );
      const declaredEnv = newCodeProps.env ?? {};
      // A deployment name that was not known when the deploy was planned can
      // turn out to be another deployment's. The saved values were set on the
      // previous one, so none is put back or unset here.
      const previousEnv =
        oldCodeProps === undefined ||
        pushesToAnotherDeployment(newCodeProps, oldCodeProps)
          ? {}
          : (oldCodeProps.env ?? {});
      const runDeploy = runCommand(
        "deploy",
        workingDirectory,
        { command: "convex", args: deploy.args },
        { ...isolatedEnv, ...deploy.env },
        commandReporting,
      );
      if (Record.isEmptyRecord(declaredEnv)) {
        yield* runDeploy;
      } else {
        yield* deploymentClient.updateEnvironmentVariables(declaredEnv);
        const restoreEnv = deploymentClient.updateEnvironmentVariables(
          Record.map(
            declaredEnv,
            (_, variableName) => previousEnv[variableName] ?? null,
          ),
        );
        yield* Effect.uninterruptibleMask((restoreInterruptibility) =>
          restoreInterruptibility(runDeploy).pipe(
            Effect.catchCause((pushCause) =>
              session
                .note(
                  "The push failed, so the environment variables it set are put back.",
                )
                .pipe(
                  Effect.andThen(restoreEnv),
                  Effect.matchCauseEffect({
                    onFailure: (restoreCause) =>
                      Effect.fail(
                        EnvironmentRestoreFailure.make({
                          variableNames: Record.keys(declaredEnv),
                          pushFailure: commandReporting.redactor.redact(
                            Cause.pretty(pushCause),
                          ),
                          restoreFailure: Cause.pretty(restoreCause),
                        }),
                      ),
                    onSuccess: () => Effect.failCause(pushCause),
                  }),
                ),
            ),
          ),
        );
      }
      const removedEnv = Record.map(
        Record.filter(
          previousEnv,
          (_, variableName) => !Record.has(declaredEnv, variableName),
        ),
        () => null,
      );
      if (!Record.isEmptyRecord(removedEnv)) {
        yield* deploymentClient.updateEnvironmentVariables(removedEnv);
      }
      const pushedUrls = {
        url: authorizedTarget.url,
        convexCloudUrl: canonicalUrls.convexCloudUrl,
        convexSiteUrl: canonicalUrls.convexSiteUrl,
      };
      const pushedTarget: CodeAttributes = Match.valueTags(authorizedTarget, {
        Cloud: ({ name }) => ({ ...pushedUrls, name }),
        SelfHosted: () => pushedUrls,
      });
      return inputHash === undefined
        ? pushedTarget
        : { ...pushedTarget, inputHash };
    }, Effect.scoped),
    delete: Effect.fn(function* ({ olds: oldCodeProps, session }) {
      const setEnv = oldCodeProps.env ?? {};
      if (Record.isEmptyRecord(setEnv)) {
        return;
      }
      const authorizedTarget = yield* Effect.fromResult(
        authorizeDeploymentTarget(oldCodeProps, "scoped"),
      );
      yield* makeDeploymentClient(authorizedTarget).pipe(
        Effect.flatMap((deploymentClient) =>
          deploymentClient.updateEnvironmentVariables(
            Record.map(setEnv, () => null),
          ),
        ),
        Effect.catchIf(isNotFoundResponse, () => Effect.void),
        Effect.catchTag("AuthConfigMissingEnvironmentVariable", () =>
          session.note(
            "Left the environment variables in place: the pushed auth config reads one of them.",
          ),
        ),
      );
    }),
  } satisfies ProviderServiceInput<
    Code,
    never,
    FileSystem | Path,
    never,
    FileSystem | Path | ChildProcessSpawner
  >;
});

/**
 * Creates the layer that registers the Alchemy provider for `Convex.Code`,
 * which runs the prepare and deploy commands as child processes.
 *
 * **Gotchas**
 *
 * The layer needs the Convex credentials service that `Convex.providers()`
 * supplies, so compose a stack's providers with `Convex.providers()` rather
 * than with this layer alone.
 *
 * @category Layers
 */
// oxlint-disable-next-line effecttsgo/lazy-effect -- Alchemy's provider packages export each provider layer as a function, such as Neon's `ProjectProvider()`, so this keeps the same call shape.
export const CodeProvider = () => Provider.effect(Code, provider);
