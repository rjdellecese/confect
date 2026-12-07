/**
 * Pairs a layer of Alchemy bindings with the two layers a Confect application
 * needs from it: one for the deployed functions and one for `alchemy deploy`.
 *
 * @module
 */

import * as Output from "alchemy/Output";
import type { Provider, ProviderCollectionLike } from "alchemy/Provider";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { Self } from "alchemy/Self";
import type { Stack } from "alchemy/Stack";
import type { Stage } from "alchemy/Stage";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Runtime from "./Runtime.js";

const TypeId = "~@confect/alchemy/Bindings/Bindings";

/**
 * The services Alchemy provides while it runs binding constructors at deploy:
 * the providers of the resources they declare, singly or as a collection, and
 * the stack and stage being deployed.
 *
 * @category Models
 */
export type DeclarationServices =
  | ProviderCollectionLike
  | Provider<any>
  | Stack
  | Stage;

/**
 * The services a binding gets from whatever hosts it: the resource that deploys
 * the functions while Alchemy runs the constructors at deploy, and
 * `Runtime.layer` inside a deployed function.
 *
 * @category Models
 */
export type HostServices = RuntimeContext | Self;

/**
 * A layer of Alchemy bindings prepared for a Confect application.
 *
 * @category Models
 */
export interface Bindings<in out Services, out E, out Requirements> {
  readonly [TypeId]: typeof TypeId;
  /**
   * The layer for the deployed functions. It provides the bindings' services
   * together with Alchemy's runtime services, and requires nothing.
   *
   * **When to use**
   *
   * Default-export it from `confect/dependencies.ts` to make the bindings
   * available to every function group, or register it in one group with
   * `Dependency.layer`.
   *
   * **Gotchas**
   *
   * A binding that fails to construct fails the invocation with a defect.
   */
  readonly runtime: Layer.Layer<Services | Runtime.Services>;
  /**
   * The layer for `alchemy deploy`. Alchemy runs the bindings' constructors
   * from it, creates what each binding needs, and sets the variables the
   * bindings read on the deployment.
   *
   * **When to use**
   *
   * Pass it as `functions` to `Convex.Functions` in `alchemy.run.ts`.
   */
  readonly declarations: Layer.Layer<
    Services,
    E,
    Exclude<Requirements, HostServices>
  >;
}

class BindingsProto {
  get [TypeId](): typeof TypeId {
    return TypeId;
  }
}

/**
 * Checks whether a value was created by {@link make}.
 *
 * @category Guards
 */
export const isBindings = (
  u: unknown,
): u is Bindings<unknown, unknown, unknown> => Predicate.hasProperty(u, TypeId);

const recordHostLogicalId = Layer.effectDiscard(
  Effect.gen(function* () {
    const host = yield* Self;
    const runtimeContext = yield* RuntimeContext;
    yield* runtimeContext.set(
      Runtime.hostLogicalIdVariable,
      Output.literal(host.LogicalId),
    );
  }),
);

/**
 * Prepares a layer of Alchemy bindings for a Confect application.
 *
 * **When to use**
 *
 * Use when Confect functions reach resources that an Alchemy stack declares,
 * such as a queue, a bucket, or a key-value namespace.
 *
 * **Details**
 *
 * A binding's constructor runs twice. At deploy it declares what the binding
 * needs and records the values to read later; in a deployed function it reads
 * those values. `declarations` is the layer for the first run and `runtime` the
 * layer for the second, both built from the one layer passed here.
 *
 * **Gotchas**
 *
 * A binding that reaches its resource through a cloud SDK needs Node.js. Convex
 * bundles `confect/dependencies.ts` into every function, including queries and
 * mutations, so register `runtime` for such a binding with `Dependency.layer`
 * in the Node action groups that use it instead.
 *
 * **Example** (Binding a generated signing key)
 *
 * ```ts
 * import { Bindings } from "@confect/alchemy";
 * import { Random } from "alchemy/Random";
 * import * as Context from "effect/Context";
 * import * as Effect from "effect/Effect";
 * import * as Layer from "effect/Layer";
 * import type * as Redacted from "effect/Redacted";
 *
 * const SigningKey = Random("SigningKey");
 *
 * class Signer extends Context.Service<
 *   Signer,
 *   { readonly key: Effect.Effect<Redacted.Redacted<string>> }
 * >()("confect/Signer") {}
 *
 * export const bindings = Bindings.make(
 *   Layer.effect(
 *     Signer,
 *     Effect.gen(function* () {
 *       const signingKey = yield* SigningKey;
 *       return { key: yield* signingKey.text };
 *     }),
 *   ),
 * );
 *
 * export default bindings.runtime;
 * ```
 *
 * @category Constructors
 *
 * @param bindings - Layer whose constructors use Alchemy bindings.
 *
 * @returns The layers for the deployed functions and for `alchemy deploy`.
 */
export const make = <
  Services,
  E,
  Requirements extends DeclarationServices | HostServices,
>(
  bindings: Layer.Layer<Services, E, Requirements>,
): Bindings<Services, E, Requirements> =>
  Object.assign(new BindingsProto(), {
    // oxlint-disable-next-line effecttsgo/unsafe-effect-type-assertion -- The resource providers a binding requires exist only at deploy. In a deployed function a binding reads the values that deploy recorded and never reaches them.
    runtime: Layer.provideMerge(bindings, Runtime.layer).pipe(
      Layer.orDie,
    ) as Layer.Layer<Services | Runtime.Services>,
    // oxlint-disable-next-line effecttsgo/unsafe-effect-type-assertion -- Alchemy provides the runtime context and the host resource while it builds this layer at deploy.
    declarations: Layer.merge(bindings, recordHostLogicalId) as Layer.Layer<
      Services,
      E,
      Exclude<Requirements, HostServices>
    >,
  });
