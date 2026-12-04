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
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { InvalidTarget } from "./Errors.js";
import type { Providers } from "./internal/Collection.js";
import * as Journal from "./internal/Journal.js";
import * as Platform from "./internal/Platform.js";
import { authorize } from "./internal/Target.js";

/**
 * A command that `Convex.Code` runs in its `cwd` before pushing, such as a code
 * generator.
 *
 * **Details**
 *
 * The commands `confect` and `convex` resolve to the `@confect/cli` and
 * `convex` packages installed in the backend workspace. Any other command is
 * looked up on `PATH`. The command runs with a minimal environment that
 * excludes the deploy key, and its output is discarded.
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
 * Desired state of a `Convex.Code` push.
 *
 * @category Models
 */
export interface CodeProps {
  /**
   * The target deployment's name and Convex cloud URL, which must refer to the
   * same deployment. Use the deployment's `.convex.cloud` address even when it
   * serves a custom domain.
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
}
/**
 * Observed state of a `Convex.Code` push.
 *
 * @category Models
 */
export interface CodeAttributes {
  /**
   * The name of the deployment that received the push.
   *
   * @category Models
   */
  readonly name: string;
  /**
   * The Convex cloud URL of the deployment that received the push, from
   * `deployment.url`. Pass it to a resource that must wait for the push.
   *
   * @category Models
   */
  readonly url: string;
  /**
   * The URL that clients use to call the deployment's functions, as Convex
   * reported it before the push. It follows the deployment's `CONVEX_CLOUD_URL`
   * override, such as a custom domain, and is otherwise the deployment's
   * default Convex cloud URL. Pass it to a frontend as its Convex URL.
   *
   * @category Models
   */
  readonly convexCloudUrl: string;
  /**
   * The URL that serves the deployment's HTTP actions, as Convex reported it
   * before the push. It follows the deployment's `CONVEX_SITE_URL` override,
   * and is otherwise the deployment's default `.convex.site` URL.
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
 * selects its target from the deploy key, independently of the workspace's
 * environment files. Before the push, the resource reads the deployment's
 * canonical URLs from Convex and outputs them as `convexCloudUrl` and
 * `convexSiteUrl`. A failed command reports its phase and exit status; its
 * output is suppressed so that it cannot leak credentials.
 *
 * **Gotchas**
 *
 * - The code is pushed on every `alchemy deploy`, even when the properties are
 *   unchanged, and `alchemy drift` skips it.
 * - Removing the resource does not erase the deployed functions or data.
 * - Declaration order creates no dependency. To push after an environment change,
 *   pass that resource's `url` as `deployment.url`. `Confect.Backend` does this
 *   for its `env` variables.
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
  static is(u: unknown): u is CommandFailure {
    return Predicate.hasProperty(u, CommandFailureTypeId);
  }

  override get message(): string {
    return this.exitStatus === undefined
      ? `Could not run the ${this.phase} command.`
      : `The ${this.phase} command exited with status ${this.exitStatus}.`;
  }
}
const manifest = Schema.fromJsonString(
  Schema.Struct({
    bin: Schema.Union([
      Schema.String,
      Schema.Record(Schema.String, Schema.String),
    ]),
  }),
);
const installedCommand = Effect.fn("Convex.installedCommand")(function* (
  cwd: string,
  command: PrepareCommand,
  phase: CommandFailure["phase"],
) {
  if (command.command !== "confect" && command.command !== "convex") {
    return command;
  }
  const path = yield* Path;
  const fs = yield* FileSystem;
  const pkg = command.command === "confect" ? "@confect/cli" : "convex";
  const manifestIn = (
    directory: string,
  ): Effect.Effect<string, CommandFailure> => {
    const candidate = path.join(directory, "node_modules", pkg, "package.json");
    const parent = path.dirname(directory);
    return fs.exists(candidate).pipe(
      Effect.orElseSucceed(() => false),
      Effect.flatMap((found) =>
        found
          ? Effect.succeed(candidate)
          : parent === directory
            ? Effect.fail(CommandFailure.make({ phase }))
            : manifestIn(parent),
      ),
    );
  };
  const location = yield* manifestIn(path.resolve(cwd));
  const info = yield* fs.readFileString(location).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(manifest)),
    Effect.mapError(() => CommandFailure.make({ phase })),
  );
  const bin =
    typeof info.bin === "string" ? info.bin : info.bin[command.command];
  if (bin === undefined || bin === "") {
    return yield* CommandFailure.make({ phase });
  }
  const executable = path.resolve(path.dirname(location), bin);
  return [".cjs", ".mjs", ".js"].includes(path.extname(bin))
    ? { command: execPath, args: [executable, ...command.args] }
    : { command: executable, args: command.args };
});

const run = Effect.fn("Convex.runCommand")(function* (
  phase: CommandFailure["phase"],
  cwd: string,
  command: PrepareCommand,
  env: Readonly<globalThis.Record<string, string>>,
) {
  const resolved = yield* installedCommand(cwd, command, phase);
  const spawner = yield* ChildProcessSpawner;
  const status = yield* spawner
    .exitCode(
      ChildProcess.make(resolved.command, resolved.args, {
        cwd,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
        extendEnv: false,
        env,
      }),
    )
    .pipe(Effect.mapError(() => CommandFailure.make({ phase })));
  if (status !== 0) {
    return yield* CommandFailure.make({ phase, exitStatus: status });
  }
});

/**
 * Effect that builds the Alchemy provider for `Convex.Code`, which runs the
 * prepare and deploy commands as child processes.
 *
 * **When to use**
 *
 * Use to assemble a custom provider layer. `Convex.providers()` already
 * installs it.
 *
 * @category Providers
 */
export const provider = Effect.gen(function* () {
  const { deployment } = yield* Platform.make;
  return {
    list: () => Effect.succeed([]),
    diff: () => Effect.succeed({ action: "update" as const }),
    reconcile: Effect.fn("Convex.Code.reconcile")(function* ({
      news,
      fqn,
      instanceId,
    }) {
      const target = yield* Effect.fromResult(
        authorize(news.deployment, news.deployKey, "scoped"),
      );
      const cwd = news.cwd ?? ".";
      const path = yield* Path;
      const fs = yield* FileSystem;
      const directory = yield* fs
        .makeTempDirectoryScoped()
        .pipe(Effect.mapError(() => CommandFailure.make({ phase: "deploy" })));
      const envFile = path.join(directory, "deployment.env");
      const env: globalThis.Record<string, string> = {};
      for (const name in processEnv) {
        const key = String.toUpperCase(name);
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
          ].includes(key)
        ) {
          continue;
        }
        const value = processEnv[name];
        if (value !== undefined) {
          env[key] = value;
        }
      }
      const isolatedEnv = {
        ...env,
        PATH:
          env.PATH === undefined
            ? path.dirname(execPath)
            : `${path.dirname(execPath)}${path.sep === "\\" ? ";" : ":"}${env.PATH}`,
        HOME: directory,
        USERPROFILE: directory,
        APPDATA: directory,
        LOCALAPPDATA: directory,
        XDG_CONFIG_HOME: directory,
        XDG_DATA_HOME: directory,
        XDG_CACHE_HOME: directory,
        CI: "1",
      };
      if (news.prepare !== undefined) {
        yield* run("prepare", cwd, news.prepare, isolatedEnv);
      }
      const material = yield* Effect.try({
        try: () => Redacted.value(news.deployKey),
        catch: () => InvalidTarget.make({ field: "deployKey" }),
      });
      yield* fs
        .writeFileString(envFile, `CONVEX_DEPLOY_KEY=${material}\n`, {
          mode: 0o600,
          flag: "wx",
        })
        .pipe(Effect.mapError(() => CommandFailure.make({ phase: "deploy" })));
      const canonical = yield* deployment(target.url, news.deployKey).pipe(
        Effect.flatMap((client) => client.getCanonicalUrls),
      );
      yield* Journal.open({ fqn, instanceId, type: Code.Type }, "apply");
      yield* run(
        "deploy",
        cwd,
        {
          command: "convex",
          args: [
            "deploy",
            "--cmd-url-env-var-name",
            "ALCHEMY_SELECTED_ORIGIN",
            "--cmd",
            'node -e "process.exit(process.env.ALCHEMY_SELECTED_ORIGIN===process.env.ALCHEMY_EXPECTED_ORIGIN?0:1)"',
            "--env-file",
            envFile,
          ],
        },
        { ...isolatedEnv, ALCHEMY_EXPECTED_ORIGIN: canonical.convexCloudUrl },
      );
      return {
        ...target,
        convexCloudUrl: canonical.convexCloudUrl,
        convexSiteUrl: canonical.convexSiteUrl,
      };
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
 * Layer that registers {@link provider} as the Alchemy provider for
 * `Convex.Code`.
 *
 * **When to use**
 *
 * Use to assemble a custom provider collection. `Convex.providers()` already
 * includes this layer.
 *
 * @category Layers
 */
export const layer = Provider.effect(Code, provider);
