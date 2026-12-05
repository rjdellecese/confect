import { CredentialsStoreLive } from "alchemy/Auth/Credentials";
import { ProfileStoreLive } from "alchemy/Auth/Profile";
import * as Provider from "alchemy/Provider";
import * as Layer from "effect/Layer";
import { Code, CodeProvider } from "./Code.js";
import { DeployKey, DeployKeyProvider } from "./DeployKey.js";
import { Deployment, DeploymentProvider } from "./Deployment.js";
import {
  EnvironmentVariable,
  EnvironmentVariableProvider,
} from "./EnvironmentVariable.js";
import { Project, ProjectProvider } from "./Project.js";
import { ConvexAuth } from "./AuthProvider.js";
import * as Credentials from "./internal/Credentials.js";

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
 * `HttpClient`. The layer also registers the Convex auth provider with Alchemy.
 * Management resources resolve their access token through it when they first
 * call the management API: from `CONVEX_ACCESS_TOKEN` in the environment,
 * `.env` or `--env-file` when it is set, otherwise from the selected Alchemy
 * profile. A `Convex.Project` without `teamId` then asks Convex once which team
 * the token belongs to. A stack that only declares `Convex.Code`,
 * `Confect.Backend`, or environment resources needs no access token.
 *
 * **Gotchas**
 *
 * Without a token, the first management operation fails, and Alchemy reports
 * which resource needed Convex credentials and how to configure them.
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
      Project,
      Deployment,
      DeployKey,
      Code,
      EnvironmentVariable,
    ]),
  ).pipe(
    Layer.provide(
      Layer.mergeAll(
        ProjectProvider(),
        DeploymentProvider(),
        DeployKeyProvider(),
        CodeProvider(),
        EnvironmentVariableProvider(),
      ),
    ),
    Layer.provide(Credentials.fromAuthProvider),
    Layer.provideMerge(ConvexAuth),
    Layer.provideMerge(ProfileStoreLive),
    Layer.provideMerge(CredentialsStoreLive),
    Layer.orDie,
  );
