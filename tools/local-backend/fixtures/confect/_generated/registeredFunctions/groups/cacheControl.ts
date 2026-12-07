import { RegisteredFunctions } from "@confect/server";
import groupLayer from "../../../groups/cacheControl.impl";
import rootDependencies from "../../../dependencies";

/**
 * Registration tree consumed by the generated Convex entry point. Implement
 * handlers with `FunctionImpl.make` from `confect/_generated/server`. To invoke
 * a function, pass a leaf from `confect/_generated/refs` to a client or runner
 * rather than importing this tree.
 *
 * @internal
 */
export default RegisteredFunctions.buildForGroup<typeof import("../../../groups/cacheControl.spec")["default"]>([], groupLayer, { shared: rootDependencies });
