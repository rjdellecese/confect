/**
 * Alchemy bindings for Confect functions, checked against the stack that
 * deploys them.
 *
 * @module
 */

import type { Provider, ProviderCollectionLike } from "alchemy/Provider";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import { unpackEnvValue } from "alchemy/RuntimeContext";
import type { Self } from "alchemy/Self";
import type { Stack } from "alchemy/Stack";
import type { Stage } from "alchemy/Stage";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as internal from "./internal/bindings.js";
import * as Runtime from "./internal/runtime.js";

declare const process: { env: Record<string, string | undefined> };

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
 * the functions while Alchemy runs the constructors at deploy, and the layer
 * {@link runtime} returns inside a deployed function.
 *
 * @category Models
 */
export type HostServices = RuntimeContext | Self;

/**
 * The services of Alchemy's that {@link runtime} provides alongside a binding's
 * own: the context a binding reads its deployment variables through, and the
 * stack and stage the functions were deployed from.
 *
 * @category Models
 */
export type RuntimeServices = RuntimeContext | Stack | Stage;

/**
 * A named layer of Alchemy bindings. It is not itself a layer: pass it to
 * `Functions.make` in the stack, and to {@link runtime} where the functions use
 * it.
 *
 * @category Models
 */
export interface Bindings<
  out Name extends string,
  in out Services,
  out E,
  out Requirements,
> {
  readonly [internal.TypeId]: typeof internal.TypeId;
  /**
   * The name the stack records for these bindings when it deploys them.
   */
  readonly name: Name;
  readonly [internal.LayerTypeId]: Layer.Layer<Services, E, Requirements>;
}

/**
 * What a stack's functions declare, as far as {@link runtime} needs to know: the
 * names of their bindings. `Functions.make` returns a value of this shape.
 *
 * @category Models
 */
export interface Declared<out Names extends string> {
  readonly bindingNames: ReadonlyArray<Names>;
}

/**
 * The argument {@link runtime} asks for when it is called without the type of
 * the stack's functions. No value has this type, so the call is rejected.
 *
 * @category Models
 */
export interface MissingFunctionsType {
  readonly missingFunctionsType: "Pass the type of the stack's functions: Bindings.runtime<typeof AppFunctions>()";
}

/**
 * The argument {@link runtime} asks for in place of bindings the stack does not
 * declare. No value has this type, so the call is rejected and the error names
 * the bindings.
 *
 * @category Models
 */
export interface Undeclared<out Name extends string> {
  readonly undeclaredBindings: Name;
}

const UndeclaredBindingsErrorTypeId =
  "~@confect/alchemy/Bindings/UndeclaredBindingsError";

/**
 * The defect a function fails with when it uses bindings that the stack which
 * deployed it did not declare.
 *
 * **Details**
 *
 * {@link runtime} rejects this at compile time for functions deployed by the
 * stack they name. It still happens when the functions reach the deployment
 * another way, such as `convex deploy` or a second stack.
 *
 * @category Errors
 */
export class UndeclaredBindingsError extends Schema.TaggedError<UndeclaredBindingsError>()(
  "UndeclaredBindingsError",
  {
    /**
     * Name of the bindings the function uses.
     *
     * @category Errors
     */
    binding: Schema.String,
    /**
     * Names of the bindings the deployment's stack declared.
     *
     * @category Errors
     */
    declared: Schema.Array(Schema.String),
  },
) {
  /**
   * Marks this value as an undeclared bindings error for runtime guards.
   *
   * @category Type IDs
   */
  readonly [UndeclaredBindingsErrorTypeId] = UndeclaredBindingsErrorTypeId;

  /**
   * Returns `true` when the value is an `UndeclaredBindingsError`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is UndeclaredBindingsError {
    return Predicate.hasProperty(u, UndeclaredBindingsErrorTypeId);
  }

  /**
   * Returns a message naming the bindings and those the deployment has.
   *
   * @category Getters
   */
  override get message(): string {
    return `The bindings "${this.binding}" were not declared by the stack that deployed these functions. Pass them to \`Functions.make\` in the stack and deploy with it. Declared: ${
      Array.isReadonlyArrayNonEmpty(this.declared)
        ? Array.join(
            Array.map(this.declared, (name) => `"${name}"`),
            ", ",
          )
        : "none"
    }.`;
  }
}

/**
 * Checks whether a value was created by {@link make}.
 *
 * @category Guards
 */
export const isBindings = (
  u: unknown,
): u is Bindings<string, unknown, unknown, unknown> =>
  Predicate.hasProperty(u, internal.TypeId);

/**
 * Names a layer whose constructors use Alchemy bindings, so that a stack can
 * declare it and Confect functions can use it.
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
 * those values. `Functions.make` arranges the first run and {@link runtime} the
 * second.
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
 * export const signer = Bindings.make(
 *   "Signer",
 *   Layer.effect(
 *     Signer,
 *     Effect.gen(function* () {
 *       const signingKey = yield* SigningKey;
 *       return { key: yield* signingKey.text };
 *     }),
 *   ),
 * );
 * ```
 *
 * @category Constructors
 *
 * @param name - Name the stack records for these bindings. Give each `make` in
 *   an application its own.
 * @param layer - Layer whose constructors use Alchemy bindings.
 *
 * @returns The bindings, to pass to `Functions.make` and to {@link runtime}.
 */
export const make = <
  const Name extends string,
  Services,
  E,
  Requirements extends DeclarationServices | HostServices,
>(
  name: Name,
  layer: Layer.Layer<Services, E, Requirements>,
): Bindings<Name, Services, E, Requirements> =>
  new internal.BindingsProto(name, layer);

/**
 * Returns the layer that provides bindings to deployed functions, and accepts
 * only bindings that the stack named by `Functions_` declares.
 *
 * **When to use**
 *
 * Default-export the layer from `confect/dependencies.ts` or one of its
 * siblings, register it in one group with `Dependency.layer`, or provide it to
 * another layer.
 *
 * **Details**
 *
 * The layer provides the bindings' services together with Alchemy's runtime
 * services, and requires nothing. Import the stack's functions as a type, so
 * the stack itself never reaches a function's bundle. The type argument is
 * required: without it every call is rejected.
 *
 * **Gotchas**
 *
 * A binding that fails to construct fails the invocation with a defect, as do
 * bindings the deployment's stack did not declare, with an
 * {@link UndeclaredBindingsError}.
 *
 * **Example** (Providing bindings to every Node action)
 *
 * ```ts
 * import { Bindings } from "@confect/alchemy";
 * import type * as Functions from "@confect/alchemy/Functions";
 * import * as Layer from "effect/Layer";
 *
 * declare const signer: Bindings.Bindings<
 *   "Signer",
 *   "Signer",
 *   never,
 *   never
 * >;
 * declare const StackFunctions: Functions.Functions<"Signer", never>;
 *
 * export default Bindings.runtime<typeof StackFunctions>()(signer);
 * ```
 *
 * @category Layers
 */
export const runtime =
  <Functions_ extends Declared<string>>() =>
  <Name extends string, Services, E, Requirements>(
    bindings: Bindings<Name, Services, E, Requirements> &
      (string extends Functions_["bindingNames"][number]
        ? MissingFunctionsType
        : [Name] extends [Functions_["bindingNames"][number]]
          ? unknown
          : Undeclared<Exclude<Name, Functions_["bindingNames"][number]>>),
  ): Layer.Layer<Services | RuntimeServices> =>
    Layer.unwrap(
      Effect.sync(() => {
        const declared =
          unpackEnvValue<ReadonlyArray<string>>(
            process.env[Runtime.declaredBindingsVariable],
          ) ?? [];
        return Array.contains(declared, bindings.name)
          ? // oxlint-disable-next-line effecttsgo/unsafe-effect-type-assertion -- The resource providers a binding requires exist only at deploy. In a deployed function a binding reads the values that deploy recorded and never reaches them.
            (Layer.provideMerge(
              bindings[internal.LayerTypeId],
              Runtime.layer,
            ).pipe(Layer.orDie) as Layer.Layer<Services | RuntimeServices>)
          : UndeclaredBindingsError.make({
              binding: bindings.name,
              declared,
            }).pipe(Effect.die, Layer.effectContext);
      }),
    );
