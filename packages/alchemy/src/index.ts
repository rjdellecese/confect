/**
 * Alchemy bindings for Confect functions, checked against the stack that
 * deploys them. Function code imports this module, so it exports nothing that a
 * stack alone uses: `Functions` is exported from `@confect/alchemy/Functions`,
 * and the `Convex` and `Confect` resources from `@confect/alchemy/Convex` and
 * `@confect/alchemy/Confect`. Function code importing this module then never
 * bundles Alchemy's deployment code.
 *
 * @category Re-exports
 */
export * as Bindings from "./Bindings.js";
