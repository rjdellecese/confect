import { Table } from "@confect/core";
import * as Schema from "effect/Schema";

export default Table.make(() =>
  Schema.Struct({
    label: Schema.String,
    dimensions: Schema.Union([
      Schema.String,
      Schema.Struct({ length: Schema.optionalKey(Schema.Finite) }),
    ]),
  }),
).index("by_length", ["dimensions.length"]);
