import { FunctionSpec, GroupSpec, MiddlewareSpec } from "@confect/core";
import * as Schema from "effect/Schema";
import type { Greeter } from "./greeter";

export class Bindings extends MiddlewareSpec.MiddlewareSpec<
  Bindings,
  { provides: Greeter }
>()("Bindings", {
  functionTypes: { query: true, mutation: false, action: true },
}) {}

export default GroupSpec.make()
  .addFunction(
    FunctionSpec.publicAction({
      name: "publish",
      args: () => ({ name: Schema.String }),
      returns: () => Schema.String,
    }).middleware(Bindings),
  )
  .addFunction(
    FunctionSpec.publicQuery({
      name: "peek",
      args: () => ({ name: Schema.String }),
      returns: () => Schema.String,
    }).middleware(Bindings),
  );
