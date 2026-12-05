import * as Namespace from "alchemy/Namespace";
import * as Output from "alchemy/Output";
import * as Array from "effect/Array";
import type * as Config from "effect/Config";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Rec from "effect/Record";
import type * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { Code } from "./Code.js";
import type { MemoOptions } from "./Code.js";
import { EnvironmentVariable } from "./EnvironmentVariable.js";

type Input<T> = T | Config.Config<T> | Output.Output<T, unknown>;
/**
 * Desired state of a `Confect.Backend`: the backend workspace, its `env`, and
 * either an existing Convex cloud `deployment` with its `deployKey` or a
 * self-hosted backend's `selfHostedUrl` with its `adminKey`. Each value may be
 * a plain value, an Effect `Config`, or the output of another resource.
 *
 * @category Models
 */
export type BackendProps = (
  | {
      /**
       * The name and Convex cloud URL of the existing deployment to push to,
       * which must refer to the same deployment. Use the deployment's
       * `.convex.cloud` address even when it serves a custom domain.
       *
       * @category Models
       */
      readonly deployment: {
        readonly name: Input<string>;
        readonly url: Input<string>;
      };
      /**
       * A deploy key issued for this deployment. With `env`, it must also
       * permit `deployment:env:write`.
       *
       * @category Models
       */
      readonly deployKey: Input<Redacted.Redacted<string>>;
      readonly selfHostedUrl?: never;
      readonly adminKey?: never;
    }
  | {
      /**
       * The URL of the self-hosted Convex backend to push to, the value that
       * Convex's CLI reads from `CONVEX_SELF_HOSTED_URL`.
       *
       * @category Models
       */
      readonly selfHostedUrl: Input<string>;
      /**
       * The self-hosted backend's admin key, the value that Convex's CLI reads
       * from `CONVEX_SELF_HOSTED_ADMIN_KEY`.
       *
       * @category Models
       */
      readonly adminKey: Input<Redacted.Redacted<string>>;
      readonly deployment?: never;
      readonly deployKey?: never;
    }
) & {
  /**
   * The backend workspace directory, where `@confect/cli` and `convex` are
   * installed. A relative path resolves against the directory that the deploy
   * started in.
   *
   * @category Models
   *
   * @default "."
   */
  readonly cwd?: string;
  /**
   * Environment variables to write before the push, by name. Each deploy writes
   * every value, whether or not the name exists, without reading the previous
   * value. A value may be `Redacted`.
   *
   * @category Models
   */
  readonly env?: Readonly<
    Record<string, Input<string | Redacted.Redacted<string>>>
  >;
  /**
   * The longest that `confect codegen`, and then `convex deploy`, may each run.
   * A number counts milliseconds; a string such as `"20 minutes"` or a
   * `Duration` also works. When a command runs longer, its whole process group
   * is stopped and the push fails with `Convex.CommandTimeout`. Without it, a
   * command may run indefinitely.
   *
   * @category Models
   */
  readonly timeout?: Duration.Input;
  /**
   * Skips codegen and the push when the hash of their inputs matches the last
   * push's. `true` hashes every file under `cwd` that `.gitignore` keeps,
   * including the `confect` and `convex` directories, plus the nearest
   * lockfile. With `memo.include`, list every file that codegen or the push
   * reads; see `Convex.MemoOptions`. The backend adds each `env` value to
   * `memo.environment`, but a backend with `env` still pushes on every deploy,
   * because the push waits for the variable writes.
   *
   * @category Models
   *
   * @default false
   */
  readonly memo?: MemoOptions | boolean;
};

const ReservedEnvironmentVariableNameTypeId =
  "~@confect/alchemy/Backend/ReservedEnvironmentVariableName";

/**
 * A `Confect.Backend` `env` name that contains `__` or `/`. The backend uses
 * each name as a resource ID, and Alchemy's state stores reserve both sequences
 * in resource IDs. Declare a `Convex.EnvironmentVariable` for that name
 * instead.
 *
 * @category Errors
 */
export class ReservedEnvironmentVariableName extends Schema.TaggedError<ReservedEnvironmentVariableName>()(
  "ReservedEnvironmentVariableName",
  {
    /**
     * The variable's name.
     *
     * @category Errors
     */
    variableName: Schema.String,
  },
) {
  /**
   * Marks this value as a `ReservedEnvironmentVariableName` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [ReservedEnvironmentVariableNameTypeId] =
    ReservedEnvironmentVariableNameTypeId;

  /**
   * Returns `true` when the value is a `ReservedEnvironmentVariableName`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(value: unknown): value is ReservedEnvironmentVariableName {
    return Predicate.hasProperty(value, ReservedEnvironmentVariableNameTypeId);
  }

  override get message() {
    return `Declare ${this.variableName} as a Convex.EnvironmentVariable: a backend's env names cannot contain __ or /.`;
  }
}

const UnresolvedEnvironmentVariableNamesTypeId =
  "~@confect/alchemy/Backend/UnresolvedEnvironmentVariableNames";

/**
 * A `Confect.Backend` whose `env` is not a plain object, for example an
 * `Output` or an Effect. The backend declares one resource per name, so resolve
 * the map in the stack first.
 *
 * @category Errors
 */
export class UnresolvedEnvironmentVariableNames extends Schema.TaggedError<UnresolvedEnvironmentVariableNames>()(
  "UnresolvedEnvironmentVariableNames",
  {},
) {
  /**
   * Marks this value as an `UnresolvedEnvironmentVariableNames` for runtime
   * guards.
   *
   * @category Type IDs
   */
  readonly [UnresolvedEnvironmentVariableNamesTypeId] =
    UnresolvedEnvironmentVariableNamesTypeId;

  /**
   * Returns `true` when the value is an `UnresolvedEnvironmentVariableNames`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(value: unknown): value is UnresolvedEnvironmentVariableNames {
    return Predicate.hasProperty(
      value,
      UnresolvedEnvironmentVariableNamesTypeId,
    );
  }

  override get message() {
    return `Environment variable names must be known when declaring the backend.`;
  }
}

const environmentEntriesFromEnv = (
  backendEnv: BackendProps["env"],
): Result.Result<
  ReadonlyArray<readonly [string, Input<string | Redacted.Redacted<string>>]>,
  ReservedEnvironmentVariableName | UnresolvedEnvironmentVariableNames
> => {
  if (backendEnv === undefined) {
    return Result.succeed([]);
  }
  if (
    !Predicate.isObject(backendEnv) ||
    Array.isArray(backendEnv) ||
    Effect.isEffect(backendEnv) ||
    Output.isOutput(backendEnv)
  ) {
    return Result.fail(UnresolvedEnvironmentVariableNames.make({}));
  }
  const environmentEntries = Rec.toEntries(backendEnv);
  const reservedEntry = Array.findFirst(
    environmentEntries,
    ([variableName]) =>
      String.includes("__")(variableName) || String.includes("/")(variableName),
  );
  return Option.isSome(reservedEntry)
    ? Result.fail(
        ReservedEnvironmentVariableName.make({
          variableName: reservedEntry.value[0],
        }),
      )
    : Result.succeed(environmentEntries);
};

const memoWithEnvironment = (
  memo: MemoOptions | true,
  environmentEntries: ReadonlyArray<
    readonly [string, Input<string | Redacted.Redacted<string>>]
  >,
) => {
  const memoOptions = memo === true ? {} : memo;
  return {
    ...memoOptions,
    environment: {
      ...memoOptions.environment,
      ...Rec.fromEntries(environmentEntries),
    },
  };
};

/**
 * The `Convex.Code` props that a backend sets only when the caller set them.
 */
interface CodeOptions {
  cwd?: string;
  timeout?: Duration.Input;
  memo?: ReturnType<typeof memoWithEnvironment>;
}

/**
 * Declares a Confect backend on an existing Convex deployment or a self-hosted
 * Convex backend: writes the `env` variables, runs `confect codegen` in `cwd`,
 * then pushes the code with `convex deploy`.
 *
 * **Details**
 *
 * The backend is a namespace named `logicalId` that holds a `Convex.Code`
 * resource and, under a nested `Environment` namespace, one
 * `Convex.EnvironmentVariable` per `env` name with the name as its ID. The push
 * starts only after every variable write succeeds, and a codegen failure
 * prevents the push. The variables need only the `deployment:env:write`
 * permission and no adoption, and they follow a deployment that was recreated.
 *
 * **Gotchas**
 *
 * - Every `env` value is written on every `alchemy deploy`. Without `memo`, the
 *   code is pushed on every deploy too, even when nothing changed.
 * - With `env`, `memo` skips nothing: the push waits for the variable writes,
 *   which run on every deploy, so the push runs too.
 * - Removing the backend, or a name from `env`, leaves the deployed functions,
 *   data, and variable values in Convex. With `RemovalPolicy.destroy()` on the
 *   backend, removing a name unsets that variable.
 * - The variable writes and the push are separate operations. The variables may
 *   have changed even when the push fails.
 * - An `env` name that contains `__` or `/` fails with
 *   `ReservedEnvironmentVariableName`. Declare a `Convex.EnvironmentVariable`
 *   for that name instead.
 * - The `env` names must be known when the backend is declared. An `env` map that
 *   is itself an `Output` or Effect fails with
 *   `UnresolvedEnvironmentVariableNames`.
 *
 * **Example** (Deploying a Confect backend to an existing deployment)
 *
 * ```ts
 * import { Confect, Convex } from "@confect/alchemy";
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
 *     const backend = yield* Confect.Backend("Backend", {
 *       deployment: {
 *         name: "happy-animal-123",
 *         url: "https://happy-animal-123.convex.cloud",
 *       },
 *       deployKey: yield* Config.Redacted("CONVEX_DEPLOY_KEY"),
 *       cwd: "apps/backend",
 *       env: { PUBLIC_ORIGIN: "https://example.com" },
 *     });
 *
 *     return { convexUrl: backend.convexCloudUrl };
 *   }),
 * );
 * ```
 *
 * **Example** (Deploying a Confect backend to a self-hosted backend)
 *
 * ```ts
 * import { Confect, Convex } from "@confect/alchemy";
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
 *     const backend = yield* Confect.Backend("Backend", {
 *       selfHostedUrl: yield* Config.String("CONVEX_SELF_HOSTED_URL"),
 *       adminKey: yield* Config.Redacted("CONVEX_SELF_HOSTED_ADMIN_KEY"),
 *       cwd: "apps/backend",
 *     });
 *
 *     return { convexUrl: backend.convexCloudUrl };
 *   }),
 * );
 * ```
 *
 * @category Resources
 *
 * @param logicalId - The name of the namespace that holds the backend's
 *   resources.
 * @param backendProps - The target deployment and its deploy key, or the
 *   self-hosted backend and its admin key, the backend workspace, and the
 *   environment variables to write.
 *
 * @returns An Effect of the `code` resource, the `environment` variable
 *   resources by name, the deployment's `name`, which is `undefined` for a
 *   self-hosted backend, its Convex cloud or self-hosted `url`, and the
 *   `convexCloudUrl` and `convexSiteUrl` that clients use. Pass
 *   `convexCloudUrl` to a frontend that must wait for the push.
 */
export const Backend = (logicalId: string, backendProps: BackendProps) =>
  Namespace.push(
    logicalId,
    Effect.gen(function* () {
      const environmentEntries = yield* Effect.fromResult(
        environmentEntriesFromEnv(backendProps.env),
      ).pipe(Effect.orDie);
      const backendTarget =
        backendProps.selfHostedUrl === undefined
          ? {
              deployment: backendProps.deployment,
              deployKey: backendProps.deployKey,
            }
          : {
              selfHostedUrl: backendProps.selfHostedUrl,
              adminKey: backendProps.adminKey,
            };
      const environmentVariables = yield* Namespace.push(
        "Environment",
        Effect.forEach(
          environmentEntries,
          ([variableName, variableValue]) =>
            EnvironmentVariable(variableName, {
              ...backendTarget,
              name: variableName,
              value: variableValue,
            }).pipe(
              Effect.map(
                (environmentVariable) =>
                  [variableName, environmentVariable] as const,
              ),
            ),
          { concurrency: 1 },
        ),
      );
      const writtenVariableUrls = Array.map(
        environmentVariables,
        ([, environmentVariable]) => environmentVariable.url,
      );
      const writtenVariableUrl = Array.isReadonlyArrayNonEmpty(
        writtenVariableUrls,
      )
        ? Output.map(
            Output.all(...writtenVariableUrls).as<
              Array.NonEmptyReadonlyArray<string>
            >(),
            Array.headNonEmpty,
          )
        : undefined;
      const prepare = { command: "confect", args: ["codegen"] };
      const codeProps =
        backendProps.selfHostedUrl === undefined
          ? {
              deployment: {
                name: backendProps.deployment.name,
                url: writtenVariableUrl ?? backendProps.deployment.url,
              },
              deployKey: backendProps.deployKey,
              prepare,
            }
          : {
              selfHostedUrl: writtenVariableUrl ?? backendProps.selfHostedUrl,
              adminKey: backendProps.adminKey,
              prepare,
            };
      const codeOptions: CodeOptions = {};
      if (backendProps.cwd !== undefined) {
        codeOptions.cwd = backendProps.cwd;
      }
      if (backendProps.timeout !== undefined) {
        codeOptions.timeout = backendProps.timeout;
      }
      if (backendProps.memo !== undefined && backendProps.memo !== false) {
        codeOptions.memo = memoWithEnvironment(
          backendProps.memo,
          environmentEntries,
        );
      }
      const code = yield* Code("Code", { ...codeProps, ...codeOptions });
      return {
        code,
        environment: Rec.fromEntries(environmentVariables),
        name: code.name,
        url: code.url,
        convexCloudUrl: code.convexCloudUrl,
        convexSiteUrl: code.convexSiteUrl,
      };
    }),
  );
