import * as SchemaToValidator from "@confect/core/SchemaToValidator";
import { Spy } from "effect/testing";

export const compileArgsSchema = Spy.make(SchemaToValidator.compileArgsSchema);
export const compileReturnsSchema = Spy.make(
  SchemaToValidator.compileReturnsSchema,
);
