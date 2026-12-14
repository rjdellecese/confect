import { FunctionSpec, GroupSpec, MiddlewareSpec } from "@confect/core";
import * as Schema from "effect/Schema";
import { Id } from "../_generated/id";

export class OverLimit extends Schema.TaggedError<OverLimit>()("OverLimit", {
  limit: Schema.FiniteFromString,
}) {}

export class RejectedEntry extends Schema.TaggedError<RejectedEntry>()(
  "RejectedEntry",
  {
    amount: Schema.FiniteFromString,
  },
) {}

export class Limit extends MiddlewareSpec.MiddlewareSpec<Limit>()("Limit", {
  functionTypes: { query: false, mutation: true, action: false },
  options: () => Schema.Struct({ limit: Schema.Finite }),
  error: () => OverLimit,
}) {}

const byCase = () => ({ caseId: Schema.String });

export default GroupSpec.make()
  .addFunction(
    FunctionSpec.publicMutation({
      name: "create",
      args: () => ({ ...byCase(), amount: Schema.FiniteFromString }),
      returns: () => Id("entries"),
      error: () => RejectedEntry,
    })
      .middleware(Limit, { limit: 100 })
      .middleware(Limit, { limit: 50 }),
  )
  .addFunction(
    FunctionSpec.publicQuery({
      name: "lookup",
      args: () => ({ id: Id("entries") }),
      returns: () => Schema.FiniteFromString,
    }),
  )
  .addFunction(
    FunctionSpec.publicQuery({
      name: "read",
      args: byCase,
      returns: () =>
        Schema.Struct({
          path: Schema.String,
          entries: Schema.Array(Schema.FiniteFromString),
          history: Schema.Array(Schema.FiniteFromString),
        }),
    }),
  )
  .addFunction(
    FunctionSpec.publicPaginatedQuery({
      name: "page",
      args: byCase,
      item: () => Schema.FiniteFromString,
    }),
  )
  .addFunction(
    FunctionSpec.publicMutation({
      name: "store",
      args: () => ({ text: Schema.String }),
      returns: () => Id("_storage"),
    }),
  )
  .addFunction(
    FunctionSpec.internalQuery({
      name: "location",
      returns: () => Schema.String,
    }),
  )
  .addFunction(
    FunctionSpec.publicAction({
      name: "consume",
      args: () => ({ id: Id("_storage") }),
      returns: () =>
        Schema.Struct({ path: Schema.String, text: Schema.String }),
    }),
  )
  .addFunction(
    FunctionSpec.publicMutation({
      name: "enqueue",
      args: byCase,
      returns: () => Id("_scheduled_functions"),
    }),
  );
