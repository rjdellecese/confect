import * as Namespace from "alchemy/Namespace";
import type * as Output from "alchemy/Output";
import * as Array from "effect/Array";
import type * as Config from "effect/Config";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import type * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Struct from "effect/Struct";
import { Code } from "./Code.js";
import type { MemoOptions, TypeCheck } from "./Code.js";
import type { DeployKeyAction } from "./DeployKey.js";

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
   * Environment variables to set before the push, by name. Each push writes
   * every value, whether or not the name exists, without reading the previous
   * value. A value may be `Redacted`.
   *
   * @category Models
   */
  readonly env?: Readonly<
    Record<string, Input<string | Redacted.Redacted<string>>>
  >;
  /**
   * How to type-check the functions after `confect codegen` and before the push
   * sets a variable or uploads a function. A failed check fails the push with
   * `Convex.TypeCheckFailedError`. See `Convex.TypeCheck`.
   *
   * @category Models
   *
   * @default "try"
   */
  readonly typeCheck?: TypeCheck;
  /**
   * The longest that `confect codegen`, the type check, and then `convex
   * deploy`, may each run. A number counts milliseconds; a string such as `"20
   * minutes"` or a `Duration` also works. When a command runs longer, its whole
   * process group is stopped and the push fails with `Convex.CommandTimeout`.
   * Without it, a command may run indefinitely.
   *
   * @category Models
   */
  readonly timeout?: Duration.Input;
  /**
   * Skips codegen and the push when the hash of their inputs matches the last
   * push's. `true` hashes every file under `cwd` that `.gitignore` keeps,
   * including the `confect` and `convex` directories, plus the nearest
   * lockfile. With `memo.include`, list every file that codegen or the push
   * reads; see `Convex.MemoOptions`. The hash covers each `env` value, so
   * changing a value pushes again.
   *
   * @category Models
   *
   * @default false
   */
  readonly memo?: MemoOptions | boolean;
};

/**
 * The deploy key actions that a `Confect.Backend` uses: `deployment:deploy` for
 * the push and `deployment:env:write` for its `env` variables.
 *
 * **When to use**
 *
 * Pass it as a `Convex.DeployKey`'s `allowedActions` when the key only deploys
 * a backend. Without `allowedActions`, Convex grants the key every action the
 * access token may perform on the deployment.
 *
 * **Example** (Issuing a key that can only deploy a backend)
 *
 * ```ts
 * import * as Confect from "@confect/alchemy/Confect";
 * import * as Convex from "@confect/alchemy/Convex";
 * import * as Effect from "effect/Effect";
 *
 * const declareKey = (deployment: { readonly name: string }) =>
 *   Effect.gen(function* () {
 *     return yield* Convex.DeployKey("DeployKey", {
 *       deployment,
 *       allowedActions: Confect.backendDeployKeyActions,
 *     });
 *   });
 * ```
 *
 * @category Deploy keys
 */
export const backendDeployKeyActions = [
  "deployment:deploy",
  "deployment:env:write",
] as const satisfies Array.NonEmptyReadonlyArray<DeployKeyAction>;

const ReservedEnvironmentVariableNameTypeId =
  "~@confect/alchemy/Backend/ReservedEnvironmentVariableName";

/**
 * A `Confect.Backend` `env` name that contains `__` or `/`, which a backend
 * does not set. Declaring the backend dies with it as a defect. Declare a
 * `Convex.EnvironmentVariable` for that name instead.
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
    variableName: Schema.NonEmptyString,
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

const environmentEntriesFromEnv = (
  backendEnv: BackendProps["env"],
): Result.Result<
  ReadonlyArray<readonly [string, Input<string | Redacted.Redacted<string>>]>,
  ReservedEnvironmentVariableName
> => {
  const environmentEntries = Record.toEntries(backendEnv ?? {});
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

/**
 * Declares a Confect backend on an existing Convex deployment or a self-hosted
 * Convex backend: runs `confect codegen` in `cwd`, type-checks the functions,
 * sets the `env` variables, then pushes the code with `convex deploy`.
 *
 * **Details**
 *
 * The backend is a namespace named `logicalId` that holds one `Convex.Code`
 * resource, which does all of this in that order. A codegen failure or a failed
 * type check stops the deploy before anything reaches the deployment. The push
 * writes every `env` value in one request, without reading the deployment's
 * variables, and starts `convex deploy` only after that write succeeds. The
 * variables need only the `deployment:env:write` permission and no adoption.
 *
 * **Gotchas**
 *
 * - Without `memo`, the code is pushed on every `alchemy deploy`, even when
 *   nothing changed, and every `env` value is written again, replacing a value
 *   changed outside the stack.
 * - Removing the backend leaves the deployed functions and data in Convex, and
 *   unsets the `env` variables unless the backend has `RemovalPolicy.retain()`.
 *   Removing a name from `env` unsets that variable after the next successful
 *   push.
 * - When `convex deploy` fails after the variables were set, the push puts back
 *   the values that the last successful push set, and fails with
 *   `Convex.EnvironmentRestoreFailure` when it cannot. See `Convex.Code`'s
 *   `env`.
 * - An `env` name that contains `__` or `/` is a mistake in the declaration, so
 *   declaring the backend dies with `ReservedEnvironmentVariableName` as a
 *   defect, which `Effect.catchTag` does not catch. Declare a
 *   `Convex.EnvironmentVariable` for that name instead.
 * - The `env` names must be known when the backend is declared, so `env` takes a
 *   plain object. Only its values may be an `Output`, Effect, or `Config`.
 *
 * **Example** (Deploying a Confect backend to an existing deployment)
 *
 * ```ts
 * import * as Confect from "@confect/alchemy/Confect";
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
 * import * as Confect from "@confect/alchemy/Confect";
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
 * @returns An Effect of the `code` resource, the deployment's `name`, which is
 *   `undefined` for a self-hosted backend, its Convex cloud or self-hosted
 *   `url`, and the `convexCloudUrl` and `convexSiteUrl` that clients use. Pass
 *   `convexCloudUrl` to a frontend that must wait for the push.
 */
export const Backend = (logicalId: string, backendProps: BackendProps) =>
  Namespace.push(
    logicalId,
    Effect.gen(function* () {
      const environmentEntries = yield* Effect.fromResult(
        environmentEntriesFromEnv(backendProps.env),
      ).pipe(Effect.orDie);
      const prepare = { command: "confect", args: ["codegen"] };
      const codeProps =
        backendProps.selfHostedUrl === undefined
          ? {
              deployment: {
                name: backendProps.deployment.name,
                url: backendProps.deployment.url,
              },
              deployKey: backendProps.deployKey,
              prepare,
            }
          : {
              selfHostedUrl: backendProps.selfHostedUrl,
              adminKey: backendProps.adminKey,
              prepare,
            };
      const code = yield* Code("Code", {
        ...codeProps,
        ...Struct.pick(backendProps, ["cwd", "timeout", "typeCheck"]),
        env: Record.fromEntries(environmentEntries),
        memo: backendProps.memo ?? false,
      });
      return {
        code,
        name: code.name,
        url: code.url,
        convexCloudUrl: code.convexCloudUrl,
        convexSiteUrl: code.convexSiteUrl,
      };
    }),
  );
