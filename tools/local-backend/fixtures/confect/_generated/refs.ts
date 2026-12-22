import * as Refs from "@confect/core/Refs";
import spec from "./spec";

/** Public and internal function references. Visibility is enforced by Convex. */
const refs: Refs.FromSpec<typeof spec> = Refs.make(spec);
export default refs;
