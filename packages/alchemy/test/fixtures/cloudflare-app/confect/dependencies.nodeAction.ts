import { Bindings } from "@confect/alchemy";
import { cache } from "./Cache";
import type { AppFunctions } from "./stack";

export default Bindings.runtime<typeof AppFunctions>()(cache);
