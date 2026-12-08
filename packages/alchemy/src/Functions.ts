/**
 * The Convex functions of an Alchemy stack, deployed together with the bindings
 * they use.
 *
 * @module
 */

import * as Array from "effect/Array";
import type * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { Backend } from "./Backend.js";
import type { BackendProps } from "./Backend.js";
import type * as Bindings from "./Bindings.js";
import * as internal from "./internal/bindings.js";
import * as Host from "./internal/host.js";

export {
  /**
   * The failure of a deploy whose functions did not pass the type check, or
   * could not be checked. See `Convex.TypeCheckFailedError`.
   *
   * @category Errors
   */
  TypeCheckFailedError,
} from "./Code.js";

const BoundEnvironmentVariableErrorTypeId =
  "~@confect/alchemy/Functions/BoundEnvironmentVariableError";

/**
 * The defect a stack dies with when `env` names a variable that the bindings
 * record on the deployment themselves.
 *
 * **Details**
 *
 * A binding reads back, in a deployed function, the variables it set at deploy,
 * so another value under one of those names would break it. Rename the `env`
 * entry. A value that a binding's constructor reads from `Config` is different:
 * an `env` entry of the same name replaces it.
 *
 * @category Errors
 */
export class BoundEnvironmentVariableError extends Schema.TaggedError<BoundEnvironmentVariableError>()(
  "BoundEnvironmentVariableError",
  {
    /**
     * The name that both `env` and the bindings set.
     *
     * @category Errors
     */
    variableName: Schema.NonEmptyString,
  },
) {
  /**
   * Marks this value as a `BoundEnvironmentVariableError` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [BoundEnvironmentVariableErrorTypeId] =
    BoundEnvironmentVariableErrorTypeId;

  /**
   * Returns `true` when the value is a `BoundEnvironmentVariableError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is BoundEnvironmentVariableError {
    return Predicate.hasProperty(u, BoundEnvironmentVariableErrorTypeId);
  }

  /**
   * Returns a message that names the variable.
   *
   * @category Getters
   */
  override get message(): string {
    return `The stack's bindings set ${this.variableName} on the deployment, so env cannot set it too. Rename the env entry.`;
  }
}

/**
 * What a stack passes when it declares its functions: the properties of
 * `Confect.Backend`, with `typeCheckCommand` in place of `typeCheck`, because
 * these functions are always type-checked.
 *
 * @category Models
 */
export type Props = BackendProps extends infer Declaration
  ? Declaration extends unknown
    ? Omit<Declaration, "typeCheck"> & {
        /**
         * The command that type-checks the functions, run in `cwd` by the
         * system shell as a `package.json` script is, after `confect codegen`
         * and before the push sets a variable or uploads a function. The deploy
         * stops unless it exits with status 0. Set it to check with a compiler
         * Convex does not run, and make it cover everything `convex/` imports.
         *
         * Without it, `convex typecheck` checks the functions at that point,
         * and the deploy stops when they cannot be checked, so it needs a
         * `convex/tsconfig.json` and the compiler Convex is configured to use,
         * `typescript` unless `convex.json` says otherwise.
         *
         * @category Models
         */
        readonly typeCheckCommand?: string;
      }
    : never
  : never;

/**
 * Declares a stack's Convex functions. Call it as you would `Confect.Backend`:
 * it declares the bindings it was made with, runs `confect codegen`,
 * type-checks the functions, sets the variables the bindings record on the
 * deployment, and pushes the functions.
 *
 * @category Models
 */
export interface Functions<
  out Names extends string,
  out Requirements,
> extends Bindings.Declared<Names> {
  (
    id: string,
    props: Props,
  ): Effect.Effect<
    Effect.Success<ReturnType<typeof Backend>>,
    Effect.Error<ReturnType<typeof Backend>>,
    Effect.Services<ReturnType<typeof Backend>> | Requirements
  >;
}

/**
 * Creates the resource that deploys a stack's Convex functions together with
 * the given bindings.
 *
 * **When to use**
 *
 * Use in `alchemy.run.ts` in place of `Confect.Backend`, and export the result
 * so function code can name its type in `Bindings.runtime`.
 *
 * **Details**
 *
 * While the stack declares the resource, it runs the bindings' constructors
 * once, which declares what each binding needs. The variables the bindings
 * record, and every value a constructor reads from `Config` on the deploying
 * machine, become environment variables of the deployment, next to those in
 * `env`. The deploy then runs `confect codegen`, type-checks the functions,
 * sets the variables, and pushes the functions with `convex deploy`. The stack
 * must provide the providers of the resources the bindings declare.
 *
 * The functions are always type-checked, because the check is what rejects a
 * function using bindings the stack does not declare: by `convex typecheck`, or
 * by `typeCheckCommand`. A deploy whose functions do not pass, or cannot be
 * checked, fails with a {@link TypeCheckFailedError} before it sets a variable
 * or uploads a function, so the functions deployed before keep working.
 *
 * **Gotchas**
 *
 * - An `env` entry replaces a value of the same name that a constructor read from
 *   `Config`. An `env` entry named like a variable that a binding records
 *   itself makes the stack die with a {@link BoundEnvironmentVariableError}.
 * - The type check runs during `alchemy deploy`, not `alchemy plan`.
 * - The variables are set before the push. When the push fails, the deploy puts
 *   back the values that the last successful deploy set; see `Convex.Code`'s
 *   `env`.
 *
 * **Example** (Deploying functions that use two bindings)
 *
 * ```ts
 * import type { Bindings } from "@confect/alchemy";
 * import * as Functions from "@confect/alchemy/Functions";
 * import type { Provider } from "alchemy/Provider";
 * import type { Random } from "alchemy/Random";
 *
 * declare const signer: Bindings.Bindings<
 *   "Signer",
 *   "Signer",
 *   never,
 *   Provider<Random>
 * >;
 * declare const cache: Bindings.Bindings<"Cache", "Cache", never, never>;
 *
 * export const AppFunctions = Functions.make(signer, cache);
 * ```
 *
 * @category Constructors
 *
 * @param bindings - Every set of bindings the stack's functions use.
 *
 * @returns A constructor for the functions resource that also records which
 *   bindings it declares.
 */
export const make = <
  const Declared extends ReadonlyArray<
    Bindings.Bindings<string, any, Config.ConfigError, any>
  >,
>(
  ...bindings: Declared
): Functions<
  Declared[number]["name"],
  [Declared[number]] extends [never]
    ? never
    : Declared[number] extends Bindings.Bindings<string, any, any, infer R>
      ? Exclude<R, Bindings.HostServices>
      : never
> =>
  Object.assign(
    (id: string, props: Props) =>
      Effect.gen(function* () {
        const { typeCheckCommand, ...backendProps } = props;
        const variables = yield* Effect.orDie(
          // oxlint-disable-next-line effecttsgo/unsafe-effect-type-assertion -- The stack provides its name, its stage and the providers while it declares this resource, and the returned effect keeps the bindings' other requirements for the stack to provide.
          Host.record(id, internal.declarations(bindings)) as Effect.Effect<
            Host.Variables,
            Config.ConfigError
          >,
        );
        const conflict = Array.findFirst(
          Record.keys(backendProps.env ?? {}),
          (variableName) => Record.has(variables.bound, variableName),
        );
        if (Option.isSome(conflict)) {
          return yield* Effect.die(
            BoundEnvironmentVariableError.make({
              variableName: conflict.value,
            }),
          );
        }
        return yield* Backend(id, {
          ...backendProps,
          env: {
            ...variables.configured,
            ...backendProps.env,
            ...variables.bound,
          },
          typeCheck:
            typeCheckCommand === undefined
              ? "enable"
              : { command: typeCheckCommand },
        });
      }),
    { bindingNames: Array.map(bindings, ({ name }) => name) },
  );
