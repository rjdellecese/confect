import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl } from "../_generated/server";
import { Settings } from "../Settings";
import boundSpec from "./bound.spec";

const read = () => Effect.service(Settings);

export default GroupImpl.make(boundSpec).pipe(
  Layer.provide(FunctionImpl.make(boundSpec, "inQuery", read)),
  Layer.provide(FunctionImpl.make(boundSpec, "inMutation", read)),
  Layer.provide(FunctionImpl.make(boundSpec, "inAction", read)),
  GroupImpl.finalize,
);
