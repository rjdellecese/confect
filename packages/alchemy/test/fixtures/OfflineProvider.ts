import { Credentials } from "../../src/internal/Credentials";
import * as Offline from "./Offline";
import { stackContext } from "./StackContext";
import type { Diff } from "alchemy/Diff";
import type { Input } from "alchemy/Input";
import type { ProviderError } from "alchemy/Provider";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/**
 * The services a Convex provider layer needs, for a test that calls a lifecycle
 * method that must not reach Convex: an `HttpClient` that refuses every request
 * and credentials that die when resolved.
 */
export const services = Layer.mergeAll(
  Offline.make().layer,
  Layer.succeed(Credentials, {
    accessToken: Effect.die("Unexpected access token resolution"),
    managementClient: Effect.die("Unexpected management client resolution"),
    tokenDetails: Effect.die("Unexpected token details lookup"),
  }),
  Digest.layerWebCrypto,
  Layer.succeedContext(stackContext),
);

/**
 * Builds a resource's provider, such as `Project.Provider`, from its provider
 * layer with the offline {@link services}.
 */
export const build = <Service, Identifier>(
  provider: Effect.Effect<Service, never, Identifier>,
  providerLayer: Layer.Layer<Identifier, never, Layer.Success<typeof services>>,
) =>
  Layer.build(providerLayer.pipe(Layer.provide(services))).pipe(
    Effect.flatMap((context) => Effect.provide(provider, context)),
  );

interface DiffingProvider<Props, Attributes> {
  readonly diff?:
    | ((input: {
        readonly id: string;
        readonly fqn: string;
        readonly instanceId: string;
        readonly olds: Props;
        readonly news: Input<Props>;
        readonly oldBindings: Array<never>;
        readonly newBindings: Array<never>;
        readonly output: Attributes | undefined;
      }) => Effect.Effect<Diff | void, ProviderError>)
    | undefined;
}

/**
 * Plans changes through a provider's `diff`, which every Convex provider
 * implements, as the engine does for a resource without bindings. It fails with
 * Alchemy's open `ProviderError`, which a test narrows at runtime.
 */
export const diffThrough =
  <Props, Attributes>(provider: DiffingProvider<Props, Attributes>) =>
  (input: {
    readonly olds: Props;
    readonly news: Input<Props>;
    readonly output: Attributes | undefined;
  }) =>
    provider.diff?.({
      id: "Resource",
      fqn: "Resource",
      instanceId: "0123456789abcdef0123456789abcdef",
      oldBindings: [],
      newBindings: [],
      ...input,
    }) ?? Effect.die("The provider implements no diff");
