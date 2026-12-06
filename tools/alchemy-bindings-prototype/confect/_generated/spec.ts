import { GroupSpec as GroupSpec_, Spec } from "@confect/core";
import ledgerSpec from "../ledger.spec";
import outboxSpec from "../outbox.spec";

/**
 * Function contract for the application, assembled from its group specs. Use it
 * to inspect the complete function tree without loading handler implementations
 * or evaluating the functions' schema factories.
 *
 * @category models
 */
const spec: Spec.Spec<{
  readonly ledger: GroupSpec_.NamedAt<typeof ledgerSpec, "ledger">;
  readonly outbox: GroupSpec_.NamedAt<typeof outboxSpec, "outbox">;
}> = Spec.fromGroups({
  ["ledger"]: ledgerSpec,
  ["outbox"]: outboxSpec,
}) as typeof spec;

export default spec;
