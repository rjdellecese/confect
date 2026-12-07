import * as Array from "effect/Array";
import * as MiddlewareAttachment from "@confect/core/MiddlewareAttachment";
import type * as MiddlewareSpec from "@confect/core/MiddlewareSpec";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import type * as Schema from "effect/Schema";
import * as DependencyRegistryItem from "./DependencyRegistryItem";
import type * as FunctionRegistryItem from "./FunctionRegistryItem";
import type * as MiddlewareRegistryItem from "./MiddlewareRegistryItem";
import * as RootDependencies from "./RootDependencies";

/**
 * One wrapper in the chain Confect applies around a function's handler on each
 * invocation: an attached middleware's implementation for the function's type,
 * or the provision of the group's dependency layers.
 *
 * @internal
 */
export interface ResolvedMiddleware {
  readonly wrapHandler: (
    handler: Effect.Effect<MiddlewareSpec.SuccessValue, any, any>,
    invocation: MiddlewareSpec.MiddlewareOptions["invocation"],
  ) => Effect.Effect<MiddlewareSpec.SuccessValue, any, any>;
  readonly error?: Schema.Codec<any, any>;
}

/* oxlint-disable effecttsgo/any-unknown-in-error-context -- Each wrapper's public signature preserves the opaque success and its spec controls service provisioning; registration erases those types before the chain is composed, and the combined error codec validates what the chain fails with. */
/**
 * Pair each middleware spec attached to a function with its registered
 * implementation for the function's type. Both misses are ruled out by the type
 * system (`GroupImpl.finalize` demands every attached middleware's
 * `MiddlewareImpl` service; `MiddlewareImpl.make`/`makeByFunctionType` cover
 * exactly the declared functionTypes, which `GroupSpec.middleware` requires to
 * cover every function). Spec identity is checked separately because
 * implementation services are keyed by string, so the type system cannot
 * distinguish same-key specs.
 *
 * The application's root dependencies and the group's dependency layers come
 * first in the chain, so they wrap every middleware and both the middleware and
 * the handler can use their services. Each invocation builds them with its own
 * memo map and closes their scope when the wrapped effect finishes; nothing is
 * shared between invocations. `Dependency.layer` and the
 * `FunctionImpl`/`MiddlewareImpl` builders check that the layers cover what the
 * handlers and middleware require.
 *
 * @internal
 */
export const resolve = (
  functionRegistryItem: FunctionRegistryItem.ConfectFunctionRegistryItem,
  middlewareRegistryItems: ReadonlyMap<
    string,
    MiddlewareRegistryItem.MiddlewareRegistryItem
  >,
  dependencyRegistryItems: ReadonlyArray<DependencyRegistryItem.DependencyRegistryItem>,
  rootDependencies: RootDependencies.RootDependencies = {},
): ReadonlyArray<ResolvedMiddleware> => {
  Result.getOrThrowWith(
    MiddlewareAttachment.validateAll(
      functionRegistryItem.middlewareAttachments,
      `function "${functionRegistryItem.name}"`,
    ),
    (error) => new Error(MiddlewareAttachment.formatValidationError(error)),
  );
  const middlewares = Array.map(
    functionRegistryItem.middlewareAttachments,
    ({ spec: middlewareSpec, options }): ResolvedMiddleware => {
      const registered = middlewareRegistryItems.get(middlewareSpec.key);
      if (registered === undefined) {
        throw new Error(
          `Middleware "${middlewareSpec.key}" is attached to this group's spec, but no implementation was provided—pipe the group's impl through \`Layer.provide(MiddlewareImpl.make(...))\` (or \`makeByFunctionType\`/\`provides\`).`,
        );
      }
      if (registered.middlewareSpec !== middlewareSpec) {
        throw new Error(
          `Middleware "${middlewareSpec.key}" attached to function "${functionRegistryItem.name}" has an implementation registered for a different spec with the same key. Register the implementation using the attached middleware spec.`,
        );
      }

      const { functionType } = functionRegistryItem.runtimeAndFunctionType;
      const middlewareImpl = registered.impls[functionType];
      if (middlewareImpl === undefined) {
        throw new Error(
          `Middleware "${middlewareSpec.key}" has no implementation for function type "${functionType}", the type of function "${functionRegistryItem.name}". Declare the function type in the middleware's \`functionTypes\` and cover it in \`MiddlewareImpl.makeByFunctionType\`.`,
        );
      }

      const wrapHandler: ResolvedMiddleware["wrapHandler"] = (
        handler,
        invocation,
      ) =>
        middlewareImpl(
          handler,
          "options" in middlewareSpec
            ? { options, invocation }
            : { invocation },
        );
      return "error" in middlewareSpec && middlewareSpec.error !== undefined
        ? { wrapHandler, error: middlewareSpec.error }
        : { wrapHandler };
    },
  );
  const dependencyLayer =
    DependencyRegistryItem.provideMergeInRegistrationOrder(
      dependencyRegistryItems,
      RootDependencies.layers(
        rootDependencies,
        functionRegistryItem.runtimeAndFunctionType,
      ),
    );
  return dependencyLayer === undefined
    ? middlewares
    : [
        {
          wrapHandler: (handler) =>
            // oxlint-disable-next-line effecttsgo/strict-effect-provide -- This Convex entry point provides the group's dependency layers per invocation, before the terminal runner executes the handler.
            Effect.provide(handler, dependencyLayer, { local: true }),
        },
        ...middlewares,
      ];
};
/* oxlint-enable effecttsgo/any-unknown-in-error-context */
