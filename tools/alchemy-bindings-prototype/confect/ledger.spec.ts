import { FunctionSpec, GroupSpec } from "@confect/core";
import * as Schema from "effect/Schema";

export class Rejected extends Schema.TaggedError<Rejected>()("Rejected", {
  reason: Schema.String,
}) {}

const Entry = Schema.Struct({
  at: Schema.DateTimeUtcFromMillis,
  count: Schema.BigInt,
});

export default GroupSpec.make()
  .addFunction(
    FunctionSpec.publicQuery({
      name: "next",
      args: () => ({ entry: Entry }),
      returns: () => Entry,
    }),
  )
  .addFunction(
    FunctionSpec.publicMutation({
      name: "record",
      args: () => ({ body: Schema.String }),
      returns: () => Schema.Finite,
      error: () => Rejected,
    }),
  )
  .addFunction(
    FunctionSpec.publicAction({
      name: "shout",
      args: () => ({ body: Schema.String }),
      returns: () => Schema.String,
    }),
  );
