import { getEnvRedactedRequired } from "alchemy/Auth/Env";
import {
  makeStoredAuthProvider,
  storedSecret,
} from "alchemy/Auth/StoredAuthProvider";
import type { StoredAuthConfig } from "alchemy/Auth/StoredAuthProvider";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

/**
 * The name under which `@confect/alchemy` registers its Alchemy auth provider,
 * as `alchemy profile` shows it.
 *
 * @category Auth
 */
export const CONVEX_AUTH_PROVIDER_NAME = "Convex";

/**
 * The Convex credentials that an Alchemy profile stores.
 *
 * @category Auth
 */
export type ConvexAuthConfig = StoredAuthConfig;

/**
 * The Convex credentials that the management resources use, and where they came
 * from.
 *
 * @category Auth
 */
export interface ConvexResolvedCredentials {
  /**
   * The kind of credential.
   *
   * @category Auth
   */
  readonly type: "accessToken";
  /**
   * The Convex access token that authorizes management API requests.
   *
   * @category Auth
   */
  readonly accessToken: Redacted.Redacted<string>;
  /**
   * Whether the token came from an Alchemy profile or from the environment.
   *
   * @category Auth
   */
  readonly source: { readonly type: "stored" | "env" };
}

const convexAuth = makeStoredAuthProvider<ConvexResolvedCredentials>({
  provider: CONVEX_AUTH_PROVIDER_NAME,
  fields: [
    {
      name: "accessToken",
      label: "Convex access token",
      description:
        "A team access token, or a token from a Convex service account, for the team whose projects the stack manages.",
      secret: true,
    },
  ],
  toResolved: (storedValues) => ({
    type: "accessToken",
    accessToken: storedSecret(storedValues.accessToken) ?? Redacted.make(""),
    source: { type: "stored" },
  }),
  readEnvironment: getEnvRedactedRequired("CONVEX_ACCESS_TOKEN").pipe(
    Effect.map((accessToken) => ({
      type: "accessToken" as const,
      accessToken,
      source: { type: "env" as const },
    })),
  ),
  environment: [{ name: "CONVEX_ACCESS_TOKEN", required: true, secret: true }],
});

/**
 * Layer that registers the Convex auth provider with Alchemy, so `alchemy
 * profile` can store a Convex access token and the management resources can
 * resolve one.
 *
 * **Details**
 *
 * Alchemy resolves the token when a management resource first calls Convex:
 * from `CONVEX_ACCESS_TOKEN` in the environment, `.env` or `--env-file` when it
 * is set, otherwise from the selected Alchemy profile. In CI only the
 * environment is used.
 *
 * `Convex.providers()` includes it; use that instead.
 *
 * @category Auth
 */
export const ConvexAuth = convexAuth.layer;
