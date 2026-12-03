import { ProviderCollection } from "alchemy/Provider";

/**
 * Service tag for the collection of Convex resource providers. Every resource
 * in this package requires it, and `Convex.providers()` supplies it to a
 * stack.
 *
 * @category Tags
 */
export class Providers extends ProviderCollection<Providers>()(
  "@confect/alchemy/Providers",
) {}
