import * as Namespace from "alchemy/Namespace";
import type * as Output from "alchemy/Output";
import type * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import { BorrowedEnvironmentVariables } from "./BorrowedEnvironmentVariables.js";
import { Code } from "./Code.js";

type Input<T> = T | Config.Config<T> | Output.Output<T, unknown>;
/**
 * Desired state of a `Confect.Backend`. Each value may be a plain value, an
 * Effect `Config`, or the output of another resource.
 *
 * @category Models
 */
export interface BackendProps {
  /**
   * The name and Convex cloud URL of the existing deployment to push to, which
   * must refer to the same deployment.
   *
   * @category Models
   */
  readonly deployment: {
    readonly name: Input<string>;
    readonly url: Input<string>;
  };
  /**
   * A deploy key issued for this deployment. With `env`, it must also permit
   * `deployment:env:view` and `deployment:env:write`.
   *
   * @category Models
   */
  readonly deployKey: Input<Redacted.Redacted<string>>;
  /**
   * The backend workspace directory, where `@confect/cli` and `convex` are
   * installed.
   *
   * @category Models
   *
   * @default "."
   */
  readonly cwd?: string;
  /**
   * Existing, readable environment variables to set before the push, by name.
   * The backend restores their original values when it releases them. Pass `{}`
   * to release every name it manages.
   *
   * @category Models
   */
  readonly env?: Readonly<
    Record<string, Input<string | Redacted.Redacted<string>>>
  >;
}

/**
 * Declares a Confect backend on an existing Convex deployment: runs `confect
 * codegen` in `cwd`, then pushes the code with `convex deploy`.
 *
 * **Details**
 *
 * The backend is a namespace named `id` that holds a `Convex.Code` resource
 * and, when `env` is given, a `Convex.BorrowedEnvironmentVariables` resource
 * that is applied before the push. A codegen failure prevents the push.
 *
 * **Gotchas**
 *
 * - The code is pushed on every `alchemy deploy`, even when the properties are
 *   unchanged.
 * - Removing the backend does not erase the deployed functions or data.
 * - `env` borrows variables that already exist and must be authorized with
 *   Alchemy adoption, such as `adopt(true)`. To create or overwrite a variable,
 *   declare a `Convex.EnvironmentVariable`.
 * - The environment update and the push are separate operations. The variables
 *   may have changed even when the push fails.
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
 *     });
 *
 *     return { url: backend.url };
 *   }),
 * );
 * ```
 *
 * @category Resources
 *
 * @param id - The name of the namespace that holds the backend's resources.
 * @param props - The target deployment, its deploy key, and the backend
 *   workspace.
 *
 * @returns An Effect of the `code` resource, the `environment` resource when
 *   `env` was given, and the deployment's `name` and `url`. Pass `url` to a
 *   resource that must wait for the push.
 */
export const Backend = (id: string, props: BackendProps) =>
  Namespace.push(
    id,
    Effect.gen(function* () {
      const environment =
        props.env === undefined
          ? undefined
          : yield* BorrowedEnvironmentVariables("Environment", {
              deployment: props.deployment,
              deployKey: props.deployKey,
              variables: props.env,
            });
      const codeProps = {
        deployment: {
          name: props.deployment.name,
          url:
            environment === undefined ? props.deployment.url : environment.url,
        },
        deployKey: props.deployKey,
        prepare: { command: "confect", args: ["codegen"] },
      };
      const code = yield* Code(
        "Code",
        props.cwd === undefined ? codeProps : { ...codeProps, cwd: props.cwd },
      );
      return { code, environment, name: code.name, url: code.url };
    }),
  );

export { ConflictingEnvironmentNames } from "./BorrowedEnvironmentVariables.js";
