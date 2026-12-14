import { Component, Table } from "@confect/core";
import * as Schema from "effect/Schema";
import { components } from "../_generated/components";

export default Table.make(() =>
  Schema.Struct({
    entries: Schema.Array(
      Schema.Struct({
        id: Component.id(components.left, "entries"),
      }),
    ),
  }),
);
