import * as Credentials from "../../src/internal/Credentials";
import * as Fetch from "./Fetch";
import * as Offline from "./Offline";
import { stackContext } from "./StackContext";
import type { Diff } from "alchemy/Diff";
import type { Input } from "alchemy/Input";
import type { ProviderError } from "alchemy/Provider";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

/**
 * The services a Convex provider layer needs, for a test that calls a lifecycle
 * method that must not reach Convex: an `HttpClient` that refuses every request
 * and credentials that die when resolved.
 */
export const services = Layer.mergeAll(
  Offline.make().layer,
  Layer.succeed(Credentials.Credentials, {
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

/**
 * The 404 that Convex sends for a project that was deleted.
 */
export const projectNotFound = () =>
  Response.json(
    { code: "ProjectNotFound", message: "Deleted for the test" },
    { status: 404 },
  );

/**
 * Builds a resource's provider whose Convex requests `answer` answers, given
 * each request's method and path, such as `GET /v1/projects/42`.
 */
export const buildAnswering = <Service, Identifier>(
  provider: Effect.Effect<Service, never, Identifier>,
  providerLayer: Layer.Layer<Identifier, never, Layer.Success<typeof services>>,
  answer: (methodAndPath: string) => Response,
) =>
  Layer.build(
    providerLayer.pipe(
      Layer.provide(
        Redacted.make("test-only-token").pipe(
          Effect.succeed,
          Credentials.layer,
        ),
      ),
      Layer.provideMerge(
        Layer.mergeAll(
          Fetch.serve((request) =>
            Effect.sync(() =>
              answer(`${request.method} ${new URL(request.url).pathname}`),
            ),
          ),
          Digest.layerWebCrypto,
          Layer.succeedContext(stackContext),
        ),
      ),
    ),
  ).pipe(Effect.flatMap((context) => Effect.provide(provider, context)));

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
