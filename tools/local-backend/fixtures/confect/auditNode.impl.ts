import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Component from "@confect/core/Component";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { components } from "./_generated/components";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import { ActionRunner } from "./_generated/services";
import auditNode from "./auditNode.spec";

const events = GroupSpec.make().addFunction(
  FunctionSpec.publicAction({
    name: "double",
    args: () => ({ input: Schema.FiniteFromString }),
    returns: () => Schema.FiniteFromString,
  }),
);
const audit = Component.bind(
  components.audit,
  Component.wrap("audit", { events }),
);

const double = FunctionImpl.make(auditNode, "double", ({ input }) =>
  Effect.gen(function* () {
    const actions = yield* ActionRunner;
    const raw = yield* actions.runAction(
      Component.native(components.audit.events.double),
      {
        input: String(input),
      },
    );
    const decoded = yield* actions.runAction(audit.events.double, { input });
    return { raw, decoded };
  }).pipe(Effect.orDie),
);

export default GroupImpl.make(auditNode).pipe(
  Layer.provide(double),
  GroupImpl.finalize,
);
