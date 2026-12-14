import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";

const byCase = () => ({ caseId: Schema.String });
const state = () =>
  Schema.Struct({
    path: Schema.String,
    entries: Schema.Array(Schema.Finite),
    history: Schema.Array(Schema.Finite),
  });

export default GroupSpec.make()
  .addFunction(
    FunctionSpec.publicMutation({
      name: "seed",
      args: byCase,
      returns: () => Schema.Finite,
    }),
  )
  .addFunction(
    FunctionSpec.publicQuery({
      name: "lookup",
      args: () => ({ id: Schema.String }),
      returns: () => Schema.String,
    }),
  )
  .addFunction(
    FunctionSpec.publicQuery({
      name: "snapshot",
      args: byCase,
      returns: () =>
        Schema.Struct({
          left: state(),
          right: state(),
          raw: Schema.Array(Schema.String),
          audit: Schema.Array(Schema.Finite),
        }),
    }),
  )
  .addFunction(
    FunctionSpec.publicMutation({
      name: "attempt",
      args: () => ({ ...byCase(), amount: Schema.Finite }),
      returns: () =>
        Schema.Struct({ tag: Schema.String, value: Schema.Finite }),
    }),
  )
  .addFunction(
    FunctionSpec.publicPaginatedQuery({
      name: "page",
      args: () => ({ ...byCase(), twice: Schema.Boolean }),
      item: () => Schema.Finite,
    }),
  )
  .addFunction(
    FunctionSpec.publicAction({
      name: "blob",
      args: () => ({ text: Schema.String }),
      returns: () =>
        Schema.Struct({ path: Schema.String, text: Schema.String }),
    }),
  )
  .addFunction(
    FunctionSpec.publicMutation({
      name: "schedule",
      args: byCase,
      returns: () => Schema.Null,
    }),
  );
