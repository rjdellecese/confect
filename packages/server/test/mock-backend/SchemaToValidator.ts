import { Spy } from "effect/testing";
import * as SchemaToValidator from "../../../core/src/SchemaToValidator";

export { compileTableSchema } from "../../../core/src/SchemaToValidator";
export const compileArgsSchema = Spy.make(SchemaToValidator.compileArgsSchema);
export const compileReturnsSchema = Spy.make(
  SchemaToValidator.compileReturnsSchema,
);
