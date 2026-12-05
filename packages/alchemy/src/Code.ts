import * as Provider from "alchemy/Provider";
import type { ProviderServiceInput } from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import { execPath, env as processEnv } from "node:process";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import { Path } from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type { Providers } from "./Providers.js";
import * as Platform from "./internal/Platform.js";
import {
  authorizeDeploymentTarget,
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
 * excludes the deploy key or admin key, and its output is discarded.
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
   * The backend workspace directory, where the `convex` package is installed.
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
 * command, then `convex deploy` from `cwd`.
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
 * reported those URLs. A failed command reports its phase and exit status; its
 * output is suppressed so that it cannot leak credentials.
 *
 * **Gotchas**
 *
 * - The code is pushed on every `alchemy deploy`, even when the properties are
 *   unchanged, and `alchemy drift` skips it.
 * - Removing the resource does not erase the deployed functions or data.
 * - Declaration order creates no dependency. To push after an environment change,
 *   pass that resource's `url` as `deployment.url` or `selfHostedUrl`.
 *   `Confect.Backend` does this for its `env` variables.
 *
 * @category Resources
 */
export const Code = Resource<Code>("Convex.Code");
const CommandFailureTypeId = "~@confect/alchemy/Code/CommandFailure";

/**
 * A `Convex.Code` command that could not run or exited with a nonzero status.
 * Its output is discarded, so the error carries only the `phase` and the
 * `exitStatus`.
 *
 * @category Errors
 */
export class CommandFailure extends Schema.TaggedError<CommandFailure>()(
  "CommandFailure",
  {
    /**
     * The command that failed: the `prepare` command or `convex deploy`.
     *
     * @category Errors
     */
    phase: Schema.Literals(["prepare", "deploy"]),
    /**
     * The command's exit status, absent when it could not start.
     *
     * @category Errors
     */
    exitStatus: Schema.optionalKey(Schema.Int),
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
    return this.exitStatus === undefined
      ? `Could not run the ${this.phase} command.`
      : `The ${this.phase} command exited with status ${this.exitStatus}.`;
  }
}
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

const runCommand = Effect.fn("Convex.Code.runCommand")(function* (
  commandPhase: CommandFailure["phase"],
  workingDirectory: string,
  requestedCommand: PrepareCommand,
  commandEnvironment: Readonly<globalThis.Record<string, string>>,
) {
  const resolvedCommand = yield* resolveInstalledCommand(
    workingDirectory,
    requestedCommand,
    commandPhase,
  );
  const childProcessSpawner = yield* ChildProcessSpawner;
  const exitStatus = yield* childProcessSpawner
    .exitCode(
      ChildProcess.make(resolvedCommand.command, resolvedCommand.args, {
        cwd: workingDirectory,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
        extendEnv: false,
        env: commandEnvironment,
      }),
    )
    .pipe(Effect.mapError(() => CommandFailure.make({ phase: commandPhase })));
  if (exitStatus !== 0) {
    return yield* CommandFailure.make({ phase: commandPhase, exitStatus });
  }
});

const deploymentEnvFile = (
  authorizedTarget: AuthorizedTarget,
  credentialValue: string,
) =>
  authorizedTarget.kind === "cloud"
    ? `CONVEX_DEPLOY_KEY=${credentialValue}\n`
    : `CONVEX_SELF_HOSTED_URL=${authorizedTarget.url}\nCONVEX_SELF_HOSTED_ADMIN_KEY=${credentialValue}\n`;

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
  authorizedTarget.kind === "cloud"
    ? {
        args: [
          "deploy",
          "--cmd-url-env-var-name",
          "ALCHEMY_SELECTED_ORIGIN",
          "--cmd",
          'node -e "process.exit(process.env.ALCHEMY_SELECTED_ORIGIN===process.env.ALCHEMY_EXPECTED_ORIGIN?0:1)"',
          "--env-file",
          envFile,
        ],
        env: { ALCHEMY_EXPECTED_ORIGIN: expectedConvexCloudUrl },
      }
    : { args: ["deploy", "--env-file", envFile], env: {} };

const provider = Effect.gen(function* () {
  const { makeDeploymentClient } = yield* Platform.make;
  return {
    list: () => Effect.succeed([]),
    diff: () => Effect.succeed({ action: "update" as const }),
    reconcile: Effect.fn(function* ({ news: newCodeProps }) {
      const authorizedTarget = yield* Effect.fromResult(
        authorizeDeploymentTarget(newCodeProps, "scoped"),
      );
      const workingDirectory = newCodeProps.cwd ?? ".";
      const path = yield* Path;
      const fileSystem = yield* FileSystem;
      const temporaryDirectory = yield* fileSystem
        .makeTempDirectoryScoped()
        .pipe(Effect.mapError(() => CommandFailure.make({ phase: "deploy" })));
      const envFile = path.join(temporaryDirectory, "deployment.env");
      const inheritedEnvironment: globalThis.Record<string, string> = {};
      for (const variableName in processEnv) {
        const normalizedName = String.toUpperCase(variableName);
        if (
          ![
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
          ].includes(normalizedName)
        ) {
          continue;
        }
        const variableValue = processEnv[variableName];
        if (variableValue !== undefined) {
          inheritedEnvironment[normalizedName] = variableValue;
        }
      }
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
      const canonicalUrls = yield* makeDeploymentClient(authorizedTarget).pipe(
        Effect.flatMap((deploymentClient) => deploymentClient.getCanonicalUrls),
      );
      const deploy = deployInvocation(
        authorizedTarget,
        envFile,
        canonicalUrls.convexCloudUrl,
      );
      yield* runCommand(
        "deploy",
        workingDirectory,
        { command: "convex", args: deploy.args },
        { ...isolatedEnv, ...deploy.env },
      );
      const pushedUrls = {
        url: authorizedTarget.url,
        convexCloudUrl: canonicalUrls.convexCloudUrl,
        convexSiteUrl: canonicalUrls.convexSiteUrl,
      };
      return authorizedTarget.kind === "cloud"
        ? { name: authorizedTarget.name, ...pushedUrls }
        : pushedUrls;
    }, Effect.scoped),
    delete: () => Effect.void,
  } satisfies ProviderServiceInput<
    Code,
    never,
    never,
    never,
    FileSystem | Path | ChildProcessSpawner
  >;
});

/**
 * Layer that registers the Alchemy provider for `Convex.Code`, which runs the
 * prepare and deploy commands as child processes.
 *
 * `Convex.providers()` includes it; use that instead.
 *
 * @category Layers
 */
// oxlint-disable-next-line effecttsgo/lazy-effect -- Alchemy's provider packages export each provider layer as a function, such as Neon's `ProjectProvider()`, so this keeps the same call shape.
export const CodeProvider = () => Provider.effect(Code, provider);
