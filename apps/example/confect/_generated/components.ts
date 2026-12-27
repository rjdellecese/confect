import { componentsGeneric } from "convex/server";

/** Function references indexed by direct mount name. */
export type Components = {
  "workpool": import("@convex-dev/workpool/_generated/component.js").ComponentApi<"workpool">;
};
const references: unknown = componentsGeneric();
/** Runtime references to the app's direct component mounts. */
export const components = references as Components;
