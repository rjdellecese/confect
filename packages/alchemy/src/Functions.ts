/**
 * The Convex functions of an Alchemy stack, deployed together with the bindings
 * they use.
 *
 * @module
 */

import * as Convex from "@alchemy.run/convex/Functions";
import type * as Config from "effect/Config";
import * as Array from "effect/Array";
import type * as Bindings from "./Bindings.js";
import * as internal from "./internal/bindings.js";

/**
 * Declares a stack's Convex functions. Call it as you would Alchemy's
 * `Convex.Functions`, without `functions`: it pushes the functions and declares
 * the bindings it was made with.
 *
 * @category Models
 */
export interface Functions<
  out Names extends string,
> extends Bindings.Declared<Names> {
  <const Id extends string>(
    id: Id,
    props: Omit<Convex.FunctionsDeclaration, "functions">,
  ): ReturnType<typeof Convex.Functions>;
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
 * At deploy, Alchemy runs the bindings' constructors, creates what each needs,
 * and sets the variables they read on the deployment. The stack must provide
 * the providers of the resources the bindings declare.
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
): Functions<Declared[number]["name"]> =>
  Object.assign(
    <const Id extends string>(
      id: Id,
      props: Omit<Convex.FunctionsDeclaration, "functions">,
    ) =>
      Convex.Functions(id, {
        ...props,
        // oxlint-disable-next-line effecttsgo/unsafe-effect-type-assertion -- Alchemy provides the host services and the stack's providers while it builds this layer at deploy.
        functions: internal.declarations(bindings) as Convex.FunctionsLayer,
      } as Convex.FunctionsDeclaration),
    { bindingNames: Array.map(bindings, ({ name }) => name) },
  );
