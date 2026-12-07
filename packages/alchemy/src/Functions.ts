/**
 * The Convex functions of an Alchemy stack, deployed together with the bindings
 * they use.
 *
 * @module
 */

import * as Convex from "@alchemy.run/convex/Functions";
import type * as Config from "effect/Config";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as Bindings from "./Bindings.js";
import * as internal from "./internal/bindings.js";

declare const process: { readonly execPath: string };

const TypeCheckFailedErrorTypeId =
  "~@confect/alchemy/Functions/TypeCheckFailedError";

/**
 * The defect a deploy dies with when its functions did not pass Convex's type
 * check, or could not be checked.
 *
 * **Details**
 *
 * The check is what rejects a function that uses bindings the stack does not
 * declare, so the functions are not pushed without it. By default it runs
 * `convex typecheck` in `rootDir`, which needs a `convex/tsconfig.json` and the
 * compiler Convex is configured to use, `typescript` unless `convex.json` says
 * otherwise. Pass `typeCheckCommand` to check with another compiler.
 *
 * @category Errors
 */
export class TypeCheckFailedError extends Schema.TaggedError<TypeCheckFailedError>()(
  "TypeCheckFailedError",
  {
    /**
     * Folder whose functions were checked.
     *
     * @category Errors
     */
    rootDir: Schema.String,
    /**
     * What `convex typecheck` printed, or why it could not be run.
     *
     * @category Errors
     */
    output: Schema.String,
  },
) {
  /**
   * Marks this value as a type check failure for runtime guards.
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
  static is(u: unknown): u is TypeCheckFailedError {
    return Predicate.hasProperty(u, TypeCheckFailedErrorTypeId);
  }

  /**
   * Returns a message with the folder and the type checker's output.
   *
   * @category Getters
   */
  override get message(): string {
    return `The Convex functions in ${this.rootDir} did not pass the type check, so they were not deployed.\n${this.output}`;
  }
}

const findConvexCli = (
  directory: string,
): Effect.Effect<
  Option.Option<string>,
  never,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const candidate = path.join(directory, "node_modules/convex/bin/main.js");
    const exists = yield* fs
      .exists(candidate)
      .pipe(Effect.orElseSucceed(() => false));
    if (exists) {
      return Option.some(candidate);
    }
    const parent = path.dirname(directory);
    return parent === directory ? Option.none() : yield* findConvexCli(parent);
  });

const typeCheck = Effect.fn(function* (
  rootDir: string,
  command: string | undefined,
) {
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner;
  const directory = path.resolve(rootDir);
  const cli = yield* findConvexCli(directory);
  if (command === undefined && Option.isNone(cli)) {
    return yield* TypeCheckFailedError.make({
      rootDir,
      output:
        "No convex CLI was found. Add `convex` to the project's dependencies and install them.",
    });
  }
  const options = {
    cwd: directory,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  } as const;
  const { exitCode, output } = yield* Effect.gen(function* () {
    const child = yield* spawner.spawn(
      command === undefined
        ? ChildProcess.make(
            process.execPath,
            [...Option.toArray(cli), "typecheck"],
            options,
          )
        : ChildProcess.make(command, { ...options, shell: true }),
    );
    return yield* Effect.all(
      {
        exitCode: child.exitCode,
        output: child.all.pipe(Stream.decodeText(), Stream.mkString),
      },
      { concurrency: "unbounded" },
    );
  }).pipe(
    Effect.scoped,
    Effect.mapError((error) =>
      TypeCheckFailedError.make({ rootDir, output: error.message }),
    ),
  );
  if (Number(exitCode) !== 0) {
    return yield* TypeCheckFailedError.make({ rootDir, output });
  }
});

/**
 * What a stack passes when it declares its functions: the properties of
 * Alchemy's `Convex.Functions` without `functions`, which {@link make} supplies.
 *
 * @category Models
 */
export type Props = Convex.FunctionsDeclaration extends infer Declaration
  ? Declaration extends unknown
    ? Omit<Declaration, "functions" | "rootDir"> & {
        /**
         * Folder holding the app's `convex/` directory and a `package.json`
         * listing `convex`.
         */
        readonly rootDir: string;
        /**
         * The command that type-checks the functions, run in `rootDir` by the
         * system shell as a `package.json` script is. The deploy stops unless
         * it exits with code 0. Set it to check with a compiler Convex does not
         * run, and make it cover everything `convex/` imports.
         *
         * @default `convex typecheck`
         */
        readonly typeCheckCommand?: string;
      }
    : never
  : never;

const push = (id: string, props: Props) => Convex.Functions(id, props);

/**
 * Declares a stack's Convex functions. Call it as you would Alchemy's
 * `Convex.Functions`, without `functions`: it type-checks the functions, pushes
 * them, and declares the bindings it was made with.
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
    Effect.Success<ReturnType<typeof push>>,
    Effect.Error<ReturnType<typeof push>>,
    | Effect.Services<ReturnType<typeof push>>
    | Requirements
    | FileSystem.FileSystem
    | Path.Path
    | ChildProcessSpawner
  >;
}

/**
 * Creates the resource that deploys a stack's Convex functions together with
 * the given bindings.
 *
 * **When to use**
 *
 * Use in `alchemy.run.ts` in place of Alchemy's `Convex.Functions`, and export
 * the result so function code can name its type in `Bindings.runtime`.
 *
 * **Details**
 *
 * The stack first type-checks the functions in `rootDir`, with `convex
 * typecheck` unless `typeCheckCommand` says otherwise, and dies with a
 * {@link TypeCheckFailedError} if the functions do not pass, or cannot be
 * checked. That check is what rejects a function using bindings the stack does
 * not declare. At deploy, Alchemy then runs the bindings' constructors, creates
 * what each needs, and sets the variables they read on the deployment. The
 * stack must provide the providers of the resources the bindings declare.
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
  Declared[number] extends Bindings.Bindings<string, any, any, infer R>
    ? Exclude<R, Bindings.HostServices>
    : never
> =>
  Object.assign(
    (id: string, props: Props) => {
      const { typeCheckCommand, ...rest } = props;
      const declaration = {
        ...rest,
        // oxlint-disable-next-line effecttsgo/unsafe-effect-type-assertion -- Alchemy provides the host services while it builds this layer at deploy, and the returned effect keeps the bindings' other requirements for the stack to provide.
        functions: internal.declarations(bindings) as Convex.FunctionsLayer,
      };
      return Effect.andThen(
        Effect.orDie(typeCheck(props.rootDir, typeCheckCommand)),
        push(id, declaration),
      );
    },
    { bindingNames: Array.map(bindings, ({ name }) => name) },
  );
