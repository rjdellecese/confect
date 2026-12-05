import { lazyCredentials } from "alchemy/Auth/Resolve";
import type { CredentialsUnavailable } from "alchemy/Auth/Resolve";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import { CONVEX_AUTH_PROVIDER_NAME } from "../AuthProvider.js";
import type { ConvexResolvedCredentials } from "../AuthProvider.js";

/**
 * The management resources' access token, resolved when a resource first calls
 * the management API and cached after that.
 *
 * @internal
 */
export class Credentials extends Context.Service<
  Credentials,
  Effect.Effect<
    { readonly accessToken: Redacted.Redacted<string> },
    CredentialsUnavailable
  >
>()("@confect/alchemy/internal/Credentials") {}

/**
 * Layer that resolves {@link Credentials} through the Convex auth provider.
 *
 * @internal
 */
export const fromAuthProvider = Layer.effect(
  Credentials,
  lazyCredentials<ConvexResolvedCredentials>()(
    CONVEX_AUTH_PROVIDER_NAME,
    (resolvedCredentials) => ({ accessToken: resolvedCredentials.accessToken }),
  ),
);
