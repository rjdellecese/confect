import * as Provider from "alchemy/Provider";
import * as Layer from "effect/Layer";
import * as Project from "./Project.js";
import * as Deployment from "./Deployment.js";
import * as DeployKey from "./DeployKey.js";
import * as Code from "./Code.js";
import * as EnvironmentVariable from "./EnvironmentVariable.js";

/**
 * Service tag for the collection of Convex resource providers. Every resource
 * in this package requires it, and `Convex.providers()` supplies it to a
 * stack.
 *
 * @category Tags
 */
export class Providers extends Provider.ProviderCollection<Providers>()(
  "@confect/alchemy/Providers",
) {}

/**
 * Creates the layer that supplies every Convex resource provider to an Alchemy
 * stack. Pass it as the stack's `providers`.
 *
 * **Details**
 *
 * The providers send their Convex API requests through the stack's
 * `HttpClient`. Management resources read the access token from the
 * `CONVEX_ACCESS_TOKEN` config each time they call the management API, so a
 * stack that only declares `Convex.Code`, `Confect.Backend`, or environment
 * resources needs no access token. To read the token from another source,
 * provide a `ConfigProvider` that supplies `CONVEX_ACCESS_TOKEN`.
 *
 * **Gotchas**
 *
 * A missing access token, or one that is blank or contains whitespace, fails
 * the first management operation with a `ConfigError` that names the key and
 * not its value.
 *
 * @category Layers
 *
 * @returns A layer providing {@link Providers}.
 */
// oxlint-disable-next-line effecttsgo/lazy-effect -- Alchemy's provider packages each export `providers()` as a function, such as `Cloudflare.providers()`, so stacks compose them with the same call shape.
export const providers = () =>
  Layer.effect(
    Providers,
    Provider.collection([
      Project.Project,
      Deployment.Deployment,
      DeployKey.DeployKey,
      Code.Code,
      EnvironmentVariable.EnvironmentVariable,
    ]),
  ).pipe(
    Layer.provide(
      Layer.mergeAll(
        Project.layer,
        Deployment.layer,
        DeployKey.layer,
        Code.layer,
        EnvironmentVariable.layer,
      ),
    ),
  );
