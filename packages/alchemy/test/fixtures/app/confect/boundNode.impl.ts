import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "./_generated/server";
import { Settings } from "./Settings";
import boundNodeSpec from "./boundNode.spec";

export default GroupImpl.make(boundNodeSpec).pipe(
  Layer.provide(
    FunctionImpl.make(boundNodeSpec, "inNodeAction", () =>
      Effect.service(Settings),
    ),
  ),
  GroupImpl.finalize,
);
