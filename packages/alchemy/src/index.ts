/**
 * Alchemy bindings for Confect functions, checked against the stack that
 * deploys them. `Functions`, which a stack uses to deploy them, is exported
 * from `@confect/alchemy/Functions` alone, so that function code importing this
 * module never bundles Alchemy's deployment code.
 *
 * @category Re-exports
 */
export * as Bindings from "./Bindings.js";
