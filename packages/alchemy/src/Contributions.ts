import * as Contributions from "alchemy/Contributions";

/**
 * What `@confect/alchemy` contributes to the Alchemy CLI outside a stack: the
 * Convex auth provider, so `alchemy profile` can store a Convex access token.
 *
 * `package.json` declares this module under `alchemy.contributes`.
 *
 * @category Auth
 */
export default Contributions.make({
  name: "convex",
  auth: Contributions.lazy(
    () => import("./AuthProvider.js"),
    (authProviderModule) => authProviderModule.ConvexAuth,
  ),
});
