import { componentsGeneric } from "convex/server";

/** Function references indexed by direct mount name. */
export type Components = {

};
const references: unknown = componentsGeneric();
/** Runtime references to the app's direct component mounts. */
export const components = references as Components;
